import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "../fixture";
import { lerCaixa } from "../../packages/core/mail";

const folders = ["INBOX", "Arquivo", "Trash", "Drafts"];
const move = "mover_mensagens";

test("MCP pagina 93 mensagens no mesmo dia e grava rascunho aprovado em caixa sem SMTP", async () => {
	const ids = Array.from({ length: 93 }, (_, i) => i + 11);
	const writes: string[] = [];
	const s = await fixture(async (_box, op, args) => {
		if (op === "status") return { total: 0, uidValidity: "1", uidNext: 1 };
		const client = {
			mailbox: {
				path: "",
				readOnly: true,
				uidValidity: 42n,
				exists: ids.length,
				uidNext: 104,
			},
			async connect() {},
			async logout() {},
			async list() {
				return [{ path: "Drafts" }, { path: "Trash" }];
			},
			async getMailboxLock(path, opts) {
				this.mailbox.path = path;
				this.mailbox.readOnly = opts.readOnly;
				return { release() {} };
			},
			async search() {
				return ids;
			},
			async fetchAll(range) {
				return range
					.split(",")
					.map(Number)
					.map((uid) => ({ uid, internalDate: "2026-12-01T14:50:00Z" }));
			},
			async append(path, message) {
				if (this.mailbox.readOnly || path !== "Drafts")
					throw Error("Pasta inesperada");
				writes.push(message.toString());
				return { uidValidity: 42n, uid: 104 };
			},
		};
		return lerCaixa(client, op, args);
	});
	const { mailbox, connect, post, state, stop } = panel(s);
	try {
		const conta = await mailbox("pessoa@example.com");
		const agent = await connect([conta], {
			pastas: { [conta]: ["Arquivo", "Drafts"] },
			especiais: { [conta]: { rascunhos: "Drafts" } },
			rascunhos: true,
		});
		expect(
			(await agent.read("list_folders", { account: conta })).folders,
		).toEqual([{ folder: "Drafts", specialUse: "\\Drafts" }]);
		const filters = {
			account: conta,
			folder: "Arquivo",
			afterUid: 10,
			uidValidity: "42",
			since: "2026-12-01T11:00-03:00",
		};
		let cursor: string | null = null;
		const seen: number[] = [];
		do {
			const result = await agent.read("search_messages", {
				...filters,
				...(cursor && { cursor }),
			});
			expect(result.messages.length).toBeLessThanOrEqual(30);
			for (const item of result.messages) {
				expect(item).toMatchObject({
					account: conta,
					folder: "Arquivo",
					uidValidity: "42",
				});
				seen.push(item.uid);
			}
			expect(seen.length).toBeLessThanOrEqual(93);
			cursor = result.nextCursor;
		} while (cursor);
		expect(seen).toEqual([...ids].reverse());
		const dados = {
			conta,
			pasta: "Drafts",
			para: "ana@example.com",
			assunto: "Teste",
			texto: "Somente um rascunho",
		};
		const operacao = "salvar_rascunho";
		const request = {
			account: conta,
			folder: dados.pasta,
			to: dados.para,
			subject: dados.assunto,
			text: dados.texto,
		};
		expect(
			(
				await agent.call("save_draft", {
					...request,
					especiais: { rascunhos: "Arquivo" },
				})
			).isError,
		).toBe(true);
		const first = await agent.read("save_draft", request);
		expect((await post("decidir", { id: first.id, aprovar: false })).ok).toBe(
			true,
		);
		const { id } = await agent.read("save_draft", request);
		expect(writes).toHaveLength(0);
		expect((await state()).fila[0]).toMatchObject({ id, operacao, dados });
		const response = await post("decidir", { id, operacao, aprovar: true });
		expect((await response.json()).resultado).toMatchObject({
			uid: 104,
			pasta: "Drafts",
			uidValidity: "42",
		});
		expect(writes).toHaveLength(1);
		expect(writes[0]).toContain(dados.texto);
		expect(s.enviados).toHaveLength(0);
		const pending = await agent.read("save_draft", request);
		const { id: tenant } = (await s.repo.tenant(s.admin))!;
		await s.repo.change(tenant, (db) => {
			delete db.agentes[0].especiais;
		});
		expect(
			(await post("decidir", { id: pending.id, operacao, aprovar: true }))
				.status,
		).toBe(400);
		expect(writes).toHaveLength(1);
	} finally {
		await stop();
	}
}, 30000);

function panel(s: Awaited<ReturnType<typeof fixture>>) {
	const clients: Client[] = [];
	const post = (path: string, data = {}, key = s.admin) =>
		fetch(new URL("/api/" + path, s.url), {
			method: "POST",
			headers: { Authorization: "Bearer " + key },
			body: JSON.stringify(data),
		});
	const state = async () => (await post("estado")).json();
	async function mailbox(email: string): Promise<string> {
		const response = await post("conta", {
			email,
			host: "imap.example.com",
			senha: "teste",
		});
		expect(response.status).toBe(200);
		return (await state()).contas.find((c) => c.email === email).id;
	}
	async function connect(contas: string[], permissions = {}) {
		const res = await post("agente", {
			nome: "Agente de teste",
			contas,
			ler: false,
			...permissions,
		});
		expect(res.status).toBe(200);
		const { chave } = await res.json();
		const client = new Client({ name: "folder-test", version: "1" });
		clients.push(client);
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
				requestInit: { headers: { Authorization: "Bearer " + chave } },
			}),
		);
		const tools = (await client.listTools()).tools.map((t) => t.name);
		const call = (name: string, args: Record<string, unknown>) =>
			client.callTool({ name, arguments: args });
		async function read(name: string, args: Record<string, unknown>) {
			const result = await call(name, args);
			expect(result.isError).toBeFalsy();
			const [first] = Array.isArray(result.content) ? result.content : [];
			expect(first?.type).toBe("text");
			return JSON.parse(first.text);
		}
		return { chave, tools, call, read };
	}
	async function stop() {
		for (const client of clients) await client.close();
		await s.stop();
	}
	return { post, state, mailbox, connect, stop };
}

test("recusa e conflito de criação não revelam nem autorizam uma pasta de outro agente", async () => {
	const writes: string[] = [];
	let lists = 0;
	const s = await fixture(async (_box, op, args) => {
		if (op === "status") return { total: 0, uidValidity: "1", uidNext: 1 };
		return lerCaixa(
			{
				async connect() {},
				async logout() {},
				async list() {
					lists++;
					return ["INBOX", ...writes].map((path) => ({ path }));
				},
				async mailboxCreate(path: string) {
					writes.push(path);
					return { path, created: true };
				},
			},
			op,
			args,
		);
	});
	const { mailbox, connect, post, state, stop } = panel(s);
	try {
		const account = await mailbox("news@example.org");
		const grant = {
			permissoes: {
				[account]: {
					ler: true,
					anexos: false,
					organizar: true,
					criarPastas: "aprovacao",
					apagar: false,
					restaurar: false,
					lixeiraVirtual: true,
					rascunhos: false,
					enviar: false,
					autoEnviar: false,
				},
			},
		};
		const a = await connect([account], grant);
		const b = await connect([account], grant);
		const args = { account, folder: "Newsletters e Ofertas" };
		const rejected = await b.read("create_folder", args);
		expect(
			(await post("decidir", { id: rejected.id, aprovar: false })).ok,
		).toBeTrue();
		const first = await a.read("create_folder", args);
		const second = await b.read("create_folder", args);
		expect(second.id).not.toBe(rejected.id);
		expect(second.id).not.toBe(first.id);
		expect(lists).toBe(0);
		expect(writes).toEqual([]);
		const approve = (id: string) =>
			post("decidir", {
				id,
				aprovar: true,
				operacao: "criar_pasta",
				autorizarPasta: true,
			});
		expect((await approve(first.id)).status).toBe(200);
		expect((await approve(second.id)).status).toBe(502);
		expect(writes).toEqual([args.folder]);
		expect((await a.read("list_folders", { account })).folders).toEqual([
			{ folder: "INBOX" },
			{ folder: args.folder },
		]);
		expect((await b.read("list_folders", { account })).folders).toEqual([
			{ folder: "INBOX" },
		]);
		expect((await b.call("status", args)).isError).toBeTrue();
		const before = lists;
		const again = await b.read("create_folder", args);
		expect(again.status).toBe(rejected.status);
		expect(again.preview).toEqual(rejected.preview);
		expect(lists).toBe(before);
		expect((await state()).fila.map((d) => d.id)).toEqual([again.id]);
	} finally {
		await stop();
	}
}, 30000);

test("MCP restringe pastas por conta e separa permissões de leitura, organização, rascunhos e envio", async () => {
	const requests: string[] = [];
	const s = await fixture(async (box, op, args) => {
		requests.push(op);
		if (op === "listar_pastas")
			return { pastas: [...folders, "Privado"].map((pasta) => ({ pasta })) };
		return { conta: box.id, pasta: args[3], uidValidity: "42", total: 2 };
	});
	const { mailbox, connect, post, state, stop } = panel(s);
	try {
		const a = await mailbox("a@example.com");
		const b = await mailbox("b@example.com");
		const legacy = await connect([a]);
		expect((await legacy.read("list_folders", { account: a })).folders).toEqual(
			[{ folder: "INBOX" }],
		);
		expect((await legacy.read("status", { account: a })).folder).toBe("INBOX");
		expect(
			(await legacy.call("status", { account: a, folder: "Arquivo" })).isError,
		).toBe(true);
		expect((await legacy.call("list_folders", { account: b })).isError).toBe(
			true,
		);

		for (const pastas of [{ [b]: ["INBOX"] }, { [a]: [] }, { [a]: ["*"] }]) {
			const res = await post("agente", {
				nome: "Inválido",
				contas: [a],
				ler: false,
				pastas,
			});
			expect(res.status).toBe(400);
		}
		for (const especiais of [
			{ [b]: { rascunhos: "Drafts" } },
			{ [a]: { rascunhos: "Privado" } },
			{ [a]: { rascunhos: "INBOX" } },
			{ [a]: { rascunhos: "Drafts", lixeira: "Drafts" } },
		]) {
			const res = await post("agente", {
				nome: "Inválido",
				contas: [a],
				ler: false,
				pastas: { [a]: folders },
				especiais,
			});
			expect(res.status).toBe(400);
		}
		const organizer = await connect([a, b], {
			organizar: true,
			pastas: { [a]: folders, [b]: ["Drafts"] },
		});
		const drafts = await connect([b], {
			rascunhos: true,
			pastas: { [b]: ["Drafts"] },
		});
		const reader = await connect([a], {
			ler: true,
			anexos: true,
			enviar: true,
		});
		for (const name of [
			"create_folder",
			"move_messages",
			"move_to_trash",
			"restore_messages",
		]) {
			expect(organizer.tools).toContain(name);
			expect(drafts.tools).not.toContain(name);
			expect(reader.tools).not.toContain(name);
		}
		expect(drafts.tools).toContain("save_draft");
		expect(drafts.tools).not.toContain("edit_draft");
		expect(organizer.tools).not.toContain("save_draft");
		for (const name of [
			"read_message",
			"list_attachments",
			"download_attachment",
			"propose_email",
			"propose_reply",
		]) {
			expect(reader.tools).toContain(name);
			expect(drafts.tools).not.toContain(name);
			expect(organizer.tools).not.toContain(name);
		}
		expect(
			(await organizer.read("list_folders", { account: a })).folders,
		).toEqual(folders.map((folder) => ({ folder })));
		expect(
			(await organizer.read("list_folders", { account: b })).folders,
		).toEqual([{ folder: "Drafts" }]);
		expect(
			(await organizer.read("status", { account: a, folder: "Arquivo" }))
				.folder,
		).toBe("Arquivo");
		const count = requests.length;
		expect((await organizer.call("status", { account: b })).isError).toBe(true);
		expect(
			(await organizer.call("list_messages", { account: b, folder: "Arquivo" }))
				.isError,
		).toBe(true);
		expect(
			(
				await organizer.call("search_messages", {
					account: a,
					text: "restrito",
				})
			).isError,
		).toBe(true);
		const params = {
			account: a,
			folder: "INBOX",
			destination: "Arquivo",
			uidValidity: "42",
			uids: [1, 2],
		};
		for (const invalid of [
			{ destination: "Privado" },
			{ folder: "Privado" },
			{ uids: [1, 1] },
			{ uids: [0] },
			{ uids: [] },
			{ confirmar: true },
		]) {
			expect(
				(await organizer.call("move_messages", { ...params, ...invalid }))
					.isError,
			).toBe(true);
		}
		expect(requests).toHaveLength(count);
		expect((await state()).fila).toHaveLength(0);
	} finally {
		await stop();
	}
}, 30000);

test("MCP só move após aprovação específica no painel e revalida as pastas antes de gravar", async () => {
	const attempts: boolean[] = [];
	let writes = 0;
	let incomplete = true;
	let beforeWrite: (() => Promise<void>) | undefined;
	const s = await fixture(async (_box, op, args) => {
		if (op === "status") return { total: 2, uidValidity: "42" };
		if (op !== move) throw Error("Operação inesperada");
		const data = args[0] as {
			conta: string;
			pasta: string;
			destino: string;
			uidValidity: string;
			uids: number[];
			confirmar: boolean;
			validar: () => Promise<void>;
			previa: unknown;
		};
		const { conta, pasta, uidValidity, destino, confirmar } = data;
		attempts.push(confirmar);
		const messages = data.uids.map((uid) => ({
			conta,
			pasta,
			uidValidity,
			uid,
			de: [],
			assunto: "item",
		}));
		const preview = {
			conta,
			pasta,
			destino,
			uidValidity,
			destinoUidValidity: "43",
			mensagens: messages,
		};
		if (incomplete) return { ...preview, mensagens: messages.slice(1) };
		if (confirmar) {
			expect(data.previa).toEqual(preview);
			await beforeWrite?.();
			await data.validar();
			writes++;
		}
		return preview;
	});
	const { mailbox, connect, post, state, stop } = panel(s);
	try {
		const conta = await mailbox("caixa@example.com");
		const agent = await connect([conta], {
			pastas: { [conta]: folders },
			organizar: true,
			rascunhos: true,
		});
		expect(agent.tools).toContain("edit_draft");
		expect(agent.tools).not.toContain("propose_email");
		const args = {
			account: conta,
			folder: "INBOX",
			destination: "Arquivo",
			uidValidity: "42",
			uids: [1, 2],
		};
		expect((await agent.call("move_messages", args)).isError).toBe(true);
		expect((await state()).fila).toHaveLength(0);
		incomplete = false;
		attempts.length = 0;
		const proposal = await agent.read("move_messages", args);
		expect(proposal.preview.messages.map((m) => m.uid)).toEqual([1, 2]);
		expect((await state()).fila[0]).toMatchObject({
			id: proposal.id,
			operacao: move,
			dados: {
				conta,
				pasta: args.folder,
				destino: args.destination,
				uidValidity: args.uidValidity,
				uids: args.uids,
			},
			previa: {
				conta,
				pasta: "INBOX",
				destino: "Arquivo",
				uidValidity: "42",
				destinoUidValidity: "43",
				mensagens: [1, 2].map((uid) => ({
					conta,
					pasta: "INBOX",
					uidValidity: "42",
					uid,
					de: [],
					assunto: "item",
				})),
			},
		});
		const approval = { id: proposal.id, aprovar: true, operacao: move };
		expect((await post("decidir", approval, agent.chave)).status).toBe(401);
		expect((await post("decidir", approval, s.other)).status).toBe(400);
		expect(
			(await post("decidir", { id: proposal.id, aprovar: true })).status,
		).toBe(400);
		expect(
			(await post("decidir", { ...approval, operacao: "restaurar" })).status,
		).toBe(400);
		expect(attempts).toEqual([false]);
		expect(writes).toBe(0);
		expect((await post("decidir", approval)).status).toBe(200);
		expect((await post("decidir", approval)).status).toBe(400);
		expect(attempts).toEqual([false, true]);
		expect(writes).toBe(1);

		const { id: tenant } = (await s.repo.tenant(s.admin))!;
		const revoke = () =>
			s.repo.change(tenant, (db) => {
				db.agentes[0].pastas = { [conta]: ["INBOX"] };
			});
		const pending = await agent.read("move_messages", args);
		const racing = await agent.read("move_messages", args);
		beforeWrite = revoke;
		expect((await post("decidir", { ...approval, id: racing.id })).status).toBe(
			502,
		);
		expect(
			(await post("decidir", { ...approval, id: pending.id })).status,
		).toBe(400);
		expect((await agent.call("move_messages", args)).isError).toBe(true);
		expect(attempts).toEqual([false, true, false, false, true]);
		expect(writes).toBe(1);
		expect(s.enviados).toHaveLength(0);
	} finally {
		await stop();
	}
}, 30000);

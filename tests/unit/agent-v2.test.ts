import { test, expect } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { app } from "../../apps/api/service";
import { repository } from "../../packages/db";
import { drizzle } from "drizzle-orm/pglite";
import { fixture } from "../fixture";
import { organize } from "../../packages/core/organization";
import { lerCaixa } from "../../packages/core/mail";
import {
	virtualKey,
	checkAccess,
	foldersFor,
} from "../../apps/api/agent-access";
import { agente } from "../../packages/core/schemas";
import type { Agent } from "../../packages/core/models";
const read = {
	ler: true,
	anexos: false,
	organizar: false,
	apagar: false,
	restaurar: false,
	lixeiraVirtual: true,
	rascunhos: false,
	enviar: false,
	autoEnviar: false,
};
const full = {
	ler: true,
	anexos: true,
	organizar: true,
	apagar: true,
	restaurar: true,
	lixeiraVirtual: true,
	rascunhos: true,
	enviar: true,
	autoEnviar: true,
};

test("MCP com 3 caixas, escopos individuais e envio direto separado das propostas", async () => {
	const previous = process.env.PROPOSTAS_POR_MINUTO;
	process.env.PROPOSTAS_POR_MINUTO = "16";
	const f = await fixture();
	const client = new Client({ name: "teste", version: "2" });
	try {
		const post = async (path: string, data = {}) =>
			fetch(new URL("/api/" + path, f.url), {
				method: "POST",
				headers: { Authorization: "Bearer " + f.admin },
				body: JSON.stringify(data),
			});
		for (const email of ["a@example.org", "b@example.org", "c@example.org"])
			expect(
				(
					await post("conta", {
						email,
						senha: "senha",
						host: "imap.example.org",
						smtp: "smtp.example.org",
					})
				).ok,
			).toBeTrue();
		const state = async () => await (await post("estado")).json();
		const [a, b, c] = (await state()).contas.map((x) => x.id);
		const grant = {
			nome: "Teste",
			contas: [a, b, c],
			ler: true,
			gerenciar: true,
			permissoes: { [a]: read, [b]: full, [c]: { ...read, enviar: true } },
		};
		expect(
			(
				await post("agente", {
					...grant,
					contas: [a, b, c, crypto.randomUUID()],
				})
			).ok,
		).toBeFalse();
		const { chave } = await (await post("agente", grant)).json();
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", f.url), {
				requestInit: { headers: { Authorization: "Bearer " + chave } },
			}),
		);
		expect((await client.listTools()).tools).toHaveLength(26);
		const call = (name: string, args = {}) =>
			client.callTool({ name, arguments: args });
		const data = JSON.stringify(await call("list_accounts"));
		expect(data).not.toContain("Virtual");
		expect(data).not.toContain("MBVault");
		const fileRequest = (
			box: string,
			id?: string,
			body?: Buffer,
			token = f.admin,
		) =>
			fetch(
				new URL("/api/attachments/" + (id ? "download" : "upload"), f.url),
				{
					method: "POST",
					headers: {
						Authorization: "Bearer " + token,
						"x-mailbox": box,
						"x-filename": "teste.pdf",
						"content-type": "application/pdf",
						"x-attachment-id": id ?? "",
					},
					body: body && new Uint8Array(body),
				},
			);
		const pdf = Buffer.from("%PDF-1.4\n%teste\n%%EOF");
		const file = await (await fileRequest(c, undefined, pdf)).json();
		expect(file.size).toBe(pdf.length);
		const large = Buffer.concat([pdf, Buffer.alloc(2 * 1024 ** 2)]);
		const big = await (await fileRequest(c, undefined, large)).json();
		expect(big.size).toBe(large.length);
		expect((await fileRequest(b, big.id)).ok).toBeFalse();
		expect((await fileRequest(c, big.id, undefined, f.other)).ok).toBeFalse();
		expect(
			Buffer.from(await (await fileRequest(c, big.id)).arrayBuffer()).equals(
				large,
			),
		).toBeTrue();
		const msg = {
			to: "ana@example.org",
			subject: "Teste",
			text: "Não enviar externamente",
		};
		expect(
			(await call("send_email", { account: a, ...msg })).isError,
		).toBeTrue();
		expect(
			(
				await call("send_email", {
					account: c,
					...msg,
					attachmentIds: [file.id],
				})
			).isError,
		).toBeTrue();
		expect(
			(
				await call("propose_email", {
					account: c,
					...msg,
					attachmentIds: [file.id],
				})
			).isError,
		).toBeFalsy();
		expect(
			(await call("propose_email", { account: b, ...msg })).isError,
		).toBeFalsy();
		expect(
			(
				await call("send_email", {
					account: b,
					...msg,
					attachmentIds: [file.id],
				})
			).isError,
		).toBeTrue();
		const importer = (await client.listTools()).tools.find(
			(t) => t.name === "import_chat_pdf",
		);
		expect(importer?._meta?.["openai/fileParams"]).toEqual(["file"]);
		const sha256 = new Bun.CryptoHasher("sha256").update(pdf).digest("hex");
		const uploadArgs = { filename: "teste.pdf", sha256 };
		expect(
			(await call("prepare_pdf_upload", { account: a, ...uploadArgs })).isError,
		).toBeTrue();
		const prepare = async () =>
			JSON.parse(
				(
					(await call("prepare_pdf_upload", { account: b, ...uploadArgs }))
						.content as any
				)[0].text,
			).token;
		const upload = (token: string, body: Buffer) =>
			fetch(new URL("/api/attachments/upload", f.url), {
				method: "POST",
				headers: {
					Authorization: "Upload " + token,
					"Content-Type": "application/pdf",
				},
				body: new Uint8Array(body),
			});
		const wrong = await prepare();
		expect(
			(await upload(wrong, Buffer.concat([pdf, Buffer.from("x")]))).ok,
		).toBeFalse();
		const ticket = await prepare();
		const direct = await (await upload(ticket, pdf)).json();
		expect(direct.sha256).toBe(sha256);
		expect((await upload(ticket, pdf)).ok).toBeFalse();
		expect(f.enviados.length).toBe(0);
		expect(
			(
				await call("send_email", {
					account: b,
					...msg,
					attachmentIds: [direct.id],
				})
			).isError,
		).toBeFalsy();
		expect(f.enviados.length).toBe(1);
		expect(f.enviados[0].conta).toBe(b);
		expect(
			(f.enviados[0] as any).attachments[0].content.equals(pdf),
		).toBeTrue();
		const queue = (await state()).fila;
		expect(queue).toHaveLength(2);
		const pending = queue.find((d) => d.conta === c);
		expect(pending.filesInfo).toEqual([file]);
		const other = queue.find((d) => d.conta === b);
		expect(
			(await post("anexar", { id: other.id, attachmentId: file.id })).ok,
		).toBeFalse();
		const extra = await (await fileRequest(b, undefined, pdf)).json();
		const updated = await (
			await post("anexar", { id: other.id, attachmentId: extra.id })
		).json();
		expect(updated.id).toBeString();
		expect(updated.id).not.toBe(other.id);
		const status = async (account, id) =>
			call("get_proposal_status", { account, id });
		expect((await status(c, other.id)).isError).toBeTrue();
		expect(JSON.stringify(await status(b, other.id))).toContain(updated.id);
		expect(JSON.stringify(await status(c, pending.id))).toContain("pending");
		expect(
			(await post("decidir", { id: other.id, aprovar: true })).ok,
		).toBeFalse();
		expect(
			(await state()).fila.find((d) => d.id === updated.id).filesInfo,
		).toEqual([extra]);
		// Recreate the API and vault with only the database and key shared.
		const repo = repository(drizzle(f.pg) as any, f.key);
		const { api } = app(
			repo,
			f.redis,
			f.key,
			async () => {
				throw Error();
			},
			async (_, d) => {
				f.enviados.push(d);
			},
		);
		const decide = () =>
			api.handle(
				new Request("http://localhost/api/decidir", {
					method: "POST",
					headers: { Authorization: "Bearer " + f.admin },
					body: JSON.stringify({ id: pending.id, aprovar: true }),
				}),
			);
		expect((await decide()).ok).toBeTrue();
		expect((await decide()).ok).toBeFalse();
		for (let n = 0; n < 3; n++)
			expect(JSON.stringify(await status(c, pending.id))).toContain("sent");
		expect(
			(await post("decidir", { id: updated.id, aprovar: false })).ok,
		).toBeTrue();
		expect(JSON.stringify(await status(b, updated.id))).toContain("rejected");
		expect(f.enviados.length).toBe(2);
		expect(
			(
				await call("reply_to_email", {
					account: b,
					text: "Teste",
					uid: 1,
					uidValidity: "1",
					attachmentIds: [direct.id],
				})
			).isError,
		).toBeFalsy();
		expect(
			(f.enviados[2] as any).attachments[0].content.equals(pdf),
		).toBeTrue();
		expect((await state()).fila).toHaveLength(0);
		expect(
			(f.enviados[1] as any).attachments[0].content.equals(pdf),
		).toBeTrue();
	} finally {
		if (previous === undefined) delete process.env.PROPOSTAS_POR_MINUTO;
		else process.env.PROPOSTAS_POR_MINUTO = previous;
		await client.close();
		await f.stop();
	}
}, 30000);

test("lixeira privada só nasce na aprovação, usa MOVE e nunca expõe o caminho IMAP", async () => {
	const id = crypto.randomUUID();
	const agent: Agent = {
		...agente.parse({
			nome: "Teste",
			contas: [id],
			permissoes: { [id]: full },
			pastas: { [id]: ["INBOX", "Trash", "Papelera"] },
		}),
		hash: "",
		id: crypto.randomUUID(),
	};
	const virtual = virtualKey(agent, id)!;
	const other = virtualKey({ ...agent, id: crypto.randomUUID() }, id)!;
	expect(virtual).not.toBe(other);
	expect(foldersFor(agent, id)).toEqual(["INBOX", "Lixeira"]);
	for (const pasta of ["Trash", other, virtual, "Papelera"])
		expect(() => checkAccess(agent, "ler", { conta: id, pasta })).toThrow();
	expect(() =>
		checkAccess(agent, "mover_mensagens", {
			conta: id,
			pasta: "INBOX",
			destino: "Lixeira",
		}),
	).toThrow();
	const events: string[] = [];
	const paths = [
		{ path: "INBOX" },
		{ path: other },
		{ path: "Removidos", flags: new Set(["\\Trash"]) },
	];
	const client: any = {
		capabilities: new Map([["MOVE", true]]),
		connect: async () => {},
		logout: async () => {},
		list: async () => paths,
		mailboxCreate: async (path: string) => {
			paths.push({ path });
			events.push("criar " + path);
			return { created: true, path };
		},
		getMailboxLock(path: string, opts: object) {
			this.mailbox = { path, ...opts, uidValidity: 42n, exists: 1, uidNext: 3 };
			return { release() {} };
		},
		fetchAll: async () => [{ uid: 2, envelope: { subject: "Teste" } }],
		messageMove: async (_, path) => {
			events.push("mover " + path);
			return true;
		},
		status: async (path: string) => ({ path, uidValidity: 42n }),
	};
	const base = {
		conta: id,
		pasta: "INBOX",
		destino: "Lixeira",
		uidValidity: "42",
		uids: [2],
		virtual,
	};
	const empty = await lerCaixa(client, "buscar", [
		{ conta: id, pasta: "Lixeira", virtual },
	]);
	expect(empty).toMatchObject({
		total: 0,
		pasta: "Lixeira",
		mensagens: [],
		proximoCursor: null,
	});
	expect(() =>
		checkAccess(
			{
				...agent,
				permissoes: {
					[id]: { ...read, lixeiraVirtual: false, organizar: true },
				},
			},
			"mover_mensagens",
			{ conta: id, pasta: "INBOX", destino: "Trash" },
		),
	).toThrow();
	const preview = await organize(client, "mover_para_lixeira", base);
	expect(events).toHaveLength(0);
	expect(JSON.stringify(preview)).not.toContain("MBVault");
	const result = await organize(client, "mover_para_lixeira", {
		...base,
		previa: preview,
		confirmar: true,
		validar: async () => true,
	});
	expect(events).toEqual(["criar " + virtual, "mover " + virtual]);
	expect(result.destino).toBe("Lixeira");
	const folders = await lerCaixa(client, "listar_pastas", [
		{
			conta: id,
			pastas: ["INBOX", "Lixeira", virtual, other, "Removidos"],
			virtual,
		},
	]);
	expect(folders.pastas).toEqual([
		{ pasta: "INBOX" },
		{ pasta: "Lixeira", usoEspecial: "\\Trash" },
	]);
	const messages = await lerCaixa(client, "listar", [
		undefined,
		undefined,
		undefined,
		"Lixeira",
		id,
		{ virtual },
	]);
	expect(client.mailbox.path).toBe(virtual);
	expect(JSON.stringify(messages)).not.toContain("MBVault");
	const restore = { ...base, pasta: "Lixeira", destino: "INBOX" };
	const before = await organize(client, "restaurar", restore);
	expect(before.mensagens?.[0].pasta).toBe("Lixeira");
	await organize(client, "restaurar", {
		...restore,
		previa: before,
		confirmar: true,
		validar: async () => true,
	});
	expect(events.at(-1)).toBe("mover INBOX");
	expect(paths.some((p) => p.path === virtual)).toBeTrue();
});

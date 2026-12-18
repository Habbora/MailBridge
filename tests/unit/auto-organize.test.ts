import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { lerCaixa } from "../../packages/core/mail";
import type { BoxPermissions } from "../../packages/core/models";
import { boxPermissions } from "../../packages/core/schemas";
import { fixture } from "../fixture";

const base: BoxPermissions = {
	ler: true,
	anexos: false,
	organizar: true,
	apagar: true,
	restaurar: true,
	lixeiraVirtual: false,
	rascunhos: true,
	enviar: false,
	autoEnviar: false,
};
const pending = "Awaiting approval in the dashboard";
const batch = { folder: "INBOX", uidValidity: "42", uids: [7, 9] };
const validity = (path: string) => (path === "INBOX" ? 42n : 84n);

test("automação exige permissão básica e é opcional para tokens antigos", () => {
	expect(boxPermissions.safeParse(base).success).toBeTrue();
	for (const change of [
		{ organizar: false, autoMover: true },
		{ apagar: false, autoApagar: true },
		{ autoMover: "false" },
		{ autoApagar: 1 },
	])
		expect(
			boxPermissions.safeParse({ ...base, ...change }).success,
		).toBeFalse();
});

async function setup() {
	const moves: { account: string; range: string; path: string }[] = [];
	const created: string[] = [];
	const reads: boolean[] = [];
	const simulation = {
		changeSubject: false,
		partial: false,
		beforeWrite: async () => {},
	};
	const s = await fixture(async (account, op, args) => {
		if (op === "status") return { total: 2, uidValidity: "42", uidNext: 10 };
		const client = {
			capabilities: new Map([["MOVE", true]]),
			async connect() {},
			async logout() {},
			async list() {
				return [
					{ path: "INBOX" },
					{ path: "Arquivo" },
					{ path: "Trash", flags: new Set(["\\Trash"]) },
					{ path: "Drafts", flags: new Set(["\\Drafts"]) },
					...created.map((path) => ({ path })),
				];
			},
			async mailboxCreate(path: string) {
				created.push(path);
				return { path, created: true };
			},
			async status(path: string) {
				return { path, uidValidity: validity(path) };
			},
			mailbox: { path: "", readOnly: true, uidValidity: 42n },
			async getMailboxLock(path, { readOnly }) {
				this.mailbox = { path, readOnly, uidValidity: validity(path) };
				if (!readOnly) await simulation.beforeWrite();
				return { release() {} };
			},
			async fetchAll(range: string) {
				reads.push(this.mailbox.readOnly);
				const changed = !this.mailbox.readOnly && simulation.changeSubject;
				return range
					.split(",")
					.map(Number)
					.map((uid) => ({
						uid,
						envelope: { subject: changed ? "Alterado" : "Mensagem" },
					}));
			},
			async messageMove(range: string, path: string) {
				if (!account.id) throw Error("Conta ausente");
				moves.push({ account: account.id, range, path });
				const uidMap = new Map(
					range
						.split(",")
						.map(Number)
						.map((uid) => [uid, uid + 10]),
				);
				if (simulation.partial) uidMap.delete(9);
				return { uidValidity: validity(path), uidMap };
			},
		};
		return lerCaixa(client, op, args);
	});
	const owner = await s.repo.tenant(s.admin);
	if (!owner) throw Error("Titular ausente");
	const tenant = owner.id;
	const state = () => s.repo.read(tenant);
	const usage = () => s.repo.platform.summary(tenant);
	const client = new Client({ name: "automation", version: "1" });
	async function post(path: string, data: object, status = 200) {
		const response = await fetch(new URL(`/api/${path}`, s.url), {
			method: "POST",
			headers: { Authorization: `Bearer ${s.admin}` },
			body: JSON.stringify(data),
		});
		expect(response.status).toBe(status);
		if (response.ok) return response.json();
	}
	async function connect(...grants: BoxPermissions[]) {
		for (const i of grants.keys())
			await post("conta", {
				email: `caixa${i}@example.org`,
				host: "imap.example.org",
				senha: "teste",
			});
		const contas = (await state()).contas.map((box) => box.id);
		const { chave } = await post("agente", {
			nome: "Automação",
			contas,
			permissoes: Object.fromEntries(contas.map((id, i) => [id, grants[i]])),
			pastas: Object.fromEntries(
				contas.map((id) => [
					id,
					["INBOX", "Arquivo", "Trash", "Drafts", "Nova"],
				]),
			),
		});
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
				requestInit: { headers: { Authorization: `Bearer ${chave}` } },
			}),
		);
		return contas;
	}
	async function call(name: string, args = {}, error = false) {
		const result = await client.callTool({ name, arguments: args });
		expect(JSON.stringify(result)).not.toMatch(/MBVault-|virtual/i);
		expect(!!result.isError, `${name} ${JSON.stringify(result)}`).toBe(error);
		const [item] = Array.isArray(result.content) ? result.content : [];
		expect(item?.type).toBe("text");
		return error ? item.text : JSON.parse(item.text);
	}
	async function stop() {
		await client.close();
		await s.stop();
	}
	return {
		connect,
		post,
		call,
		state,
		usage,
		moves,
		created,
		reads,
		simulation,
		tenant,
		repo: s.repo,
		stop,
	};
}

test("o mesmo token move em A, descarta em B e só restaura após aprovação", async () => {
	const s = await setup();
	try {
		const [a, b] = await s.connect(
			{ ...base, autoMover: true },
			{ ...base, autoApagar: true, lixeiraVirtual: true },
		);
		const accounts = await s.call("list_accounts");
		const permissions = (id: string) =>
			accounts.find((box) => box.id === id).permissions;
		expect(permissions(a)).toContain("autoMove");
		expect(permissions(a)).not.toContain("autoTrash");
		expect(permissions(b)).toContain("autoTrash");
		expect(permissions(b)).not.toContain("autoMove");

		const archive = { ...batch, destination: "Arquivo" };
		const moved = await s.call("move_messages", { ...archive, account: a });
		const trashed = await s.call("move_to_trash", {
			...batch,
			account: b,
			destination: "Lixeira",
		});
		const success = {
			...batch,
			status: "Move accepted by the IMAP server",
			destinationUidValidity: "84",
			newUids: [
				{ uid: 7, newUid: 17 },
				{ uid: 9, newUid: 19 },
			],
			partial: false,
		};
		expect(moved).toMatchObject({
			...success,
			account: a,
			operation: "move_messages",
			destination: "Arquivo",
		});
		expect(trashed).toMatchObject({
			...success,
			account: b,
			operation: "move_to_trash",
			destination: "Lixeira",
		});
		expect(s.reads).toEqual([true, false, true, false]);
		expect(s.created).toHaveLength(1);
		expect(s.created[0]).toMatch(/^MBVault-[a-f0-9]{32}$/);
		expect(s.moves).toEqual([
			{ account: a, range: "7,9", path: "Arquivo" },
			{ account: b, range: "7,9", path: s.created[0] },
		]);
		expect((await s.state()).fila).toHaveLength(0);
		await s.post(
			"decidir",
			{ id: trashed.id, aprovar: true, operacao: "mover_para_lixeira" },
			400,
		);

		const { folders } = await s.call("list_folders", { account: b });
		expect(folders.filter((f) => f.specialUse === "\\Trash")).toEqual([
			{ folder: "Lixeira", specialUse: "\\Trash" },
		]);
		const restore = await s.call("restore_messages", {
			account: b,
			folder: trashed.destination,
			destination: "INBOX",
			uidValidity: trashed.destinationUidValidity,
			uids: trashed.newUids.map((m) => m.newUid),
		});
		expect(restore.preview.messages.map((m) => m.folder)).toEqual([
			"Lixeira",
			"Lixeira",
		]);
		const queued = [
			restore,
			await s.call("move_to_trash", {
				...batch,
				account: a,
				destination: "Trash",
			}),
			await s.call("move_messages", { ...archive, account: b }),
		];
		for (const item of queued) expect(item.status).toBe(pending);
		expect((await s.state()).fila.map((p) => p.id).sort()).toEqual(
			queued.map((p) => p.id).sort(),
		);
		expect(s.moves).toHaveLength(2);
		expect((await s.usage()).used.alteracoes).toBe(2);
		const approval = { id: restore.id, aprovar: true, operacao: "restaurar" };
		await s.post("decidir", approval);
		await s.post("decidir", approval, 400);
		expect(s.moves).toHaveLength(3);
		expect(s.moves.at(-1)).toEqual({
			account: b,
			range: "17,19",
			path: "INBOX",
		});
		expect((await s.usage()).used.alteracoes).toBe(3);
	} finally {
		await s.stop();
	}
}, 30000);

test("sem automação as duas operações ficam pendentes e não consomem alterações", async () => {
	const s = await setup();
	try {
		const [account] = await s.connect(base);
		for (const [name, extra] of [
			["move_messages", { destination: "Arquivo", autoMove: true }],
			["move_to_trash", { destination: "Trash", autoTrash: true }],
			["move_to_trash", { destination: "Trash", confirmar: true }],
		] as const) {
			await s.call(name, { ...batch, account, ...extra }, true);
		}
		expect(s.reads).toEqual([]);
		await s.call(
			"move_messages",
			{ ...batch, account, destination: "Trash" },
			true,
		);
		const move = await s.call("move_messages", {
			...batch,
			account,
			destination: "Arquivo",
		});
		const trash = await s.call("move_to_trash", {
			...batch,
			account,
			destination: "Trash",
		});
		expect(move.status).toBe(pending);
		expect(trash.status).toBe(pending);
		expect(trash.preview).not.toHaveProperty("destinationUidValidity");
		expect(
			(await s.state()).fila.find((item) => item.id === trash.id),
		).toMatchObject({
			previa: { destinoUidValidity: "84" },
		});
		expect(s.reads).toEqual([true, true]);
		expect(s.moves).toHaveLength(0);
		expect((await s.state()).fila).toHaveLength(2);
		expect((await s.usage()).used.alteracoes).toBe(0);
	} finally {
		await s.stop();
	}
}, 30000);

test("lixeira real respeita a cota e automação não se estende a criar pastas ou salvar rascunhos", async () => {
	const s = await setup();
	try {
		const [account] = await s.connect({
			...base,
			autoMover: true,
			autoApagar: true,
		});
		const { plan } = await s.usage();
		await s.repo.platform.savePlan({ ...plan, alteracoes: 1 });
		const args = { ...batch, account, destination: "Trash" };
		s.simulation.partial = true;
		const partial = await s.call("move_to_trash", args);
		expect(partial).toMatchObject({
			status:
				"Partial or inconsistent move. Check both folders before retrying.",
			partial: true,
			newUids: [{ uid: 7, newUid: 17 }],
		});
		expect(s.moves).toEqual([{ account, range: "7,9", path: "Trash" }]);
		expect(s.created).toHaveLength(0);
		expect((await s.usage()).used.alteracoes).toBe(0);
		s.simulation.partial = false;
		await s.call("move_to_trash", {
			...args,
			folder: "Arquivo",
			uidValidity: "84",
		});
		expect((await s.usage()).used.alteracoes).toBe(1);
		const reason = await s.call(
			"move_messages",
			{ ...args, destination: "Arquivo" },
			true,
		);
		expect(reason).toContain("Monthly allowance for changes exhausted");
		const create = await s.call("create_folder", { account, folder: "Nova" });
		expect(create.status).toBe(pending);
		const draft = await s.call("save_draft", {
			account,
			folder: "Drafts",
			to: "a@example.org",
			subject: "Teste",
			text: "Teste",
		});
		expect(draft.status).toBe(pending);
		expect((await s.state()).fila).toHaveLength(2);
		expect(s.moves).toHaveLength(2);
		expect((await s.usage()).used.alteracoes).toBe(1);
	} finally {
		await s.stop();
	}
}, 30000);

test("uma prévia divergente ou permissão revogada antes do MOVE impede escrita e cobrança", async () => {
	const s = await setup();
	try {
		const [account] = await s.connect({
			...base,
			autoMover: true,
			autoApagar: true,
			lixeiraVirtual: true,
		});
		const args = { ...batch, account, destination: "Arquivo" };
		s.simulation.changeSubject = true;
		await s.call("move_messages", args, true);
		expect(s.reads).toEqual([true, false]);
		s.simulation.changeSubject = false;
		for (const flag of ["autoMover", "autoApagar"] as const) {
			s.simulation.beforeWrite = async () => {
				await s.repo.change(s.tenant, (state) => {
					const grant = state.agentes[0].permissoes?.[account];
					if (!grant) throw Error("Permissão ausente");
					grant[flag] = false;
				});
			};
			if (flag === "autoMover") await s.call("move_messages", args, true);
			else
				await s.call(
					"move_to_trash",
					{ ...args, destination: "Lixeira" },
					true,
				);
			expect(
				(await s.state()).agentes[0].permissoes?.[account][flag],
			).toBeFalse();
		}
		expect(s.moves).toHaveLength(0);
		expect(s.created).toHaveLength(0);
		expect((await s.state()).fila).toHaveLength(0);
		expect((await s.usage()).used.alteracoes).toBe(0);
	} finally {
		await s.stop();
	}
}, 30000);

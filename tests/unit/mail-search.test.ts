import { expect, test } from "bun:test";
import type { SearchObject } from "imapflow";
import { lerCaixa } from "../../packages/core/mail";
import { SearchError } from "../../packages/core/search";

const pasta = "Projetos/Orçamentos";
const conta = "teste";
const uidValidity = "42";
const ref = { conta, pasta, uidValidity };

function mailbox(ids: number[], dates: Record<number, string> = {}) {
	const queries: SearchObject[] = [];
	const batches: number[][] = [];
	return {
		ids,
		queries,
		batches,
		released: 0,
		closed: 0,
		mailbox: {
			readOnly: true,
			path: pasta,
			uidValidity: 42n,
			uidNext: 310,
			exists: ids.length,
		},
		async connect() {},
		async logout() {
			this.closed++;
		},
		async getMailboxLock(path: string, options: unknown) {
			expect(options).toEqual({ readOnly: true });
			this.mailbox.path = path;
			return { release: () => this.released++ };
		},
		async search(query: SearchObject, options: unknown) {
			expect(options).toEqual({ uid: true, strict: true });
			queries.push(query);
			// Simule UIDs duplicados, fora de ordem ou já fora da página.
			return ids;
		},
		async fetchAll(range: string, fields: unknown, options: unknown) {
			expect(fields).toEqual({ envelope: true, internalDate: true });
			expect(options).toEqual({ uid: true });
			const batch = range.split(",").map(Number);
			batches.push(batch);
			return batch.map((uid) => ({
				uid,
				internalDate: dates[uid] ?? "2026-03-01T00:00:00Z",
			}));
		},
	};
}

test("LIST omite pastas não selecionáveis e não confere uso especial por nome", async () => {
	const client = {
		closed: 0,
		async connect() {},
		async logout() {
			this.closed++;
		},
		async list() {
			return [
				{ path: "INBOX" },
				{ path: "Lixeira", specialUse: "\\Trash", specialUseSource: "name" },
				{ path: "Apagados", flags: new Set(["\\Trash"]) },
				{
					path: "Cartas",
					specialUse: "\\Drafts",
					specialUseSource: "extension",
				},
				{ path: "Projetos", flags: new Set(["\\NoSelect"]) },
				{ path: pasta },
				{ path: "Inexistente", flags: new Set(["\\NonExistent"]) },
				{ path: "Antiga", listed: false },
			];
		},
	};
	const list = (pastas?: string[]) =>
		lerCaixa(client, "listar_pastas", [{ conta, pastas }]);
	expect(
		await list(["inbox", "Lixeira", "Apagados", "Projetos", "Cartas"]),
	).toEqual({
		pastas: [
			{ pasta: "Lixeira" },
			{ pasta: "Apagados", usoEspecial: "\\Trash" },
			{ pasta: "Cartas", usoEspecial: "\\Drafts" },
		],
	});
	expect(await list([])).toEqual({ pastas: [] });
	expect((await list()).pastas.map((f) => f.pasta)).toEqual([
		"INBOX",
		"Lixeira",
		"Apagados",
		"Cartas",
		pasta,
	]);
	expect(client.closed).toBe(3);
});

test("LIST aplica apenas papéis explícitos para caminhos exatos sem substituir o servidor", async () => {
	const folders = [
		{ path: "INBOX" },
		{ path: "INBOX.Drafts", specialUse: "\\Drafts", specialUseSource: "name" },
		{ path: "INBOX.Trash", specialUse: "\\Trash", specialUseSource: "name" },
		{ path: "INBOX.Enviados", flags: new Set(["\\Sent"]) },
	];
	const client = {
		...mailbox([]),
		async list() {
			return folders;
		},
	};
	const list = async (especiais = {}, pastas?: string[]) =>
		(await lerCaixa(client, "listar_pastas", [{ conta, pastas, especiais }]))
			.pastas;
	const especiais = { rascunhos: "INBOX.Drafts", lixeira: "INBOX.Trash" };
	expect(await list(especiais)).toEqual([
		{ pasta: "INBOX" },
		{ pasta: "INBOX.Drafts", usoEspecial: "\\Drafts" },
		{ pasta: "INBOX.Trash", usoEspecial: "\\Trash" },
		{ pasta: "INBOX.Enviados", usoEspecial: "\\Sent" },
	]);
	const plain = [
		{ pasta: "INBOX" },
		{ pasta: "INBOX.Drafts" },
		{ pasta: "INBOX.Trash" },
		{ pasta: "INBOX.Enviados", usoEspecial: "\\Sent" },
	];
	expect(await list()).toEqual(plain);
	expect(await list({ rascunhos: "INBOX", lixeira: "INBOX.Enviados" })).toEqual(
		plain,
	);
	expect(
		await list({ rascunhos: "INBOX.Drafts", lixeira: "INBOX.Drafts" }),
	).toEqual(plain);
	expect(await list({ rascunhos: "inbox.drafts", lixeira: "Trash" })).toEqual(
		plain,
	);
	folders.push({ path: "Outra", flags: new Set(["\\Trash"]) });
	expect(await list(especiais, ["INBOX.Drafts", "INBOX.Trash"])).toEqual([
		{ pasta: "INBOX.Drafts", usoEspecial: "\\Drafts" },
		{ pasta: "INBOX.Trash" },
	]);
	expect(await list(especiais, [])).toEqual([]);
});

test("páginas por UID sobrevivem a entregas e remoções sem repetir itens", async () => {
	const client = mailbox([4, 9, 6, 8, 3, 1, 9, 7]);
	const original = {
		...ref,
		aposUid: 3,
		limite: 2,
		de: "remetente",
		naoLidas: true,
	};
	const page = (args = {}) =>
		lerCaixa(client, "buscar", [{ ...original, ...args }]);
	const first = await page();
	expect(first.mensagens.map((m) => m.uid)).toEqual([9, 8]);
	expect(first.mensagens[0]).toMatchObject({ ...ref, uid: 9 });
	expect(first.encontradas).toBe(5);
	expect(client.queries[0].uid).toMatch(/^4:/);
	const cursor = first.proximoCursor;
	expect(cursor).not.toContain(original.de);
	client.ids.push(10);
	client.ids.splice(client.ids.indexOf(8), 1);
	const next = await page({ cursor, limite: 100, uidValidity: undefined });
	expect(client.queries[1].uid).toBe("4:7");
	expect(next.mensagens.map((m) => m.uid)).toEqual([7, 6, 4]);
	expect(next.proximoCursor).toBeNull();
	for (const changed of [
		{ pasta: "INBOX" },
		{ conta: "outra" },
		{ de: "outro" },
		{ naoLidas: false },
		{ aposUid: 4 },
		{ cursor: cursor + "x" },
	])
		await expect(page({ cursor, ...changed })).rejects.toBeInstanceOf(
			SearchError,
		);
	client.mailbox.uidValidity = 43n;
	await expect(page({ cursor, uidValidity: undefined })).rejects.toBeInstanceOf(
		SearchError,
	);
	expect(client.queries).toHaveLength(2);
	expect(client.released).toBe(client.closed);
});

test("UID exato e incremental exigem UIDVALIDITY válido e respeitam os limites", async () => {
	const client = mailbox(Array.from({ length: 105 }, (_, n) => n + 1));
	const search = (args) =>
		lerCaixa(client, "buscar", [{ conta, pasta, ...args }]);
	for (const bad of [
		{ uid: 42 },
		{ aposUid: 1 },
		{ uid: 2, uidValidity: "41" },
		{ limite: 0 },
		{ limite: 101 },
		{ desde: "2025-02-29" },
		{ antes: "2026-03-01T06:00:00" },
	])
		await expect(search(bad)).rejects.toBeInstanceOf(SearchError);
	expect(client.queries).toHaveLength(0);
	const single = await search({ uid: 42, uidValidity });
	expect(client.queries[0].uid).toBe("42");
	expect(single.mensagens.map((m) => m.uid)).toEqual([42]);
	expect(single.proximoCursor).toBeNull();
	expect((await search({ limite: 100 })).mensagens).toHaveLength(100);
	expect((await search({ aposUid: 0 })).mensagens).toHaveLength(30);
	expect(
		(await search({ uidValidity, aposUid: 4294967295 })).mensagens,
	).toEqual([]);
});

test("horários usam INTERNALDATE, inclusive após uma página vazia de 100 candidatos", async () => {
	const client = mailbox(
		Array.from({ length: 104 }, (_, i) => i + 1),
		{
			4: "2026-03-02T03:00:00Z",
			3: "2026-03-01T23:59:59-03:00",
			2: "2026-03-02T02:00:00Z",
			1: "2026-03-02T01:59:59Z",
		},
	);
	const query = (cursor?: string) =>
		lerCaixa(client, "buscar", [
			{
				conta,
				pasta,
				limite: 1,
				cursor,
				desde: "2026-03-01T23:00:00-03:00",
				antes: "2026-03-02T00:00:00-03:00",
			},
		]);
	const first = await query();
	expect(first.mensagens).toEqual([]);
	expect(first.proximoCursor).toBeString();
	expect(client.batches.flat()).toHaveLength(100);
	expect(client.queries[0].since).toEqual(new Date("2026-03-01"));
	expect(client.queries[0].before).toEqual(new Date("2026-03-04"));
	const second = await query(first.proximoCursor);
	expect(second.mensagens.map((m) => m.uid)).toEqual([3]);
	const third = await query(second.proximoCursor);
	expect(third.mensagens.map((m) => m.uid)).toEqual([2]);
	const last = await query(third.proximoCursor);
	expect(last.mensagens).toEqual([]);
	expect(last.proximoCursor).toBeNull();
});

test("MESSAGELIMIT avança por janelas de UID, inclusive quando uma está vazia", async () => {
	const client = { ...mailbox([2, 3, 8, 9]), messageLimit: 3 };
	client.mailbox.uidNext = 10;
	const page = (cursor?: string) =>
		lerCaixa(client, "buscar", [{ conta, pasta, cursor }]);
	const newest = await page();
	expect(newest.mensagens.map((m) => m.uid)).toEqual([9, 8]);
	const middle = await page(newest.proximoCursor);
	expect(middle.mensagens).toEqual([]);
	const oldest = await page(middle.proximoCursor);
	expect(oldest.mensagens.map((m) => m.uid)).toEqual([3, 2]);
	expect(oldest.proximoCursor).toBeNull();
	expect(client.queries.map((q) => q.uid)).toEqual(["7:9", "4:6", "1:3"]);
});

test("caixa grande limita SEARCH e não avança sobre uma resposta inválida", async () => {
	const client = mailbox([1, 2, 10001]);
	client.mailbox.exists = 10001;
	client.mailbox.uidNext = 10002;
	const page = (cursor?: string) =>
		lerCaixa(client, "buscar", [{ conta, pasta, cursor }]);
	const first = await page();
	expect(first.mensagens.map((m) => m.uid)).toEqual([10001, 2]);
	const search = client.search;
	client.search = async () => {
		throw Error("Resposta incompleta");
	};
	await expect(page(first.proximoCursor)).rejects.toThrow(
		"Repita a mesma página",
	);
	client.search = search;
	const fetchAll = client.fetchAll;
	client.fetchAll = async () => [];
	await expect(page(first.proximoCursor)).rejects.toThrow(
		"Lote IMAP incompleto",
	);
	client.fetchAll = fetchAll;
	const last = await page(first.proximoCursor);
	expect(last.mensagens.map((m) => m.uid)).toEqual([1]);
	expect(last.proximoCursor).toBeNull();
	expect(client.queries.map((q) => q.uid)).toEqual(["2:10001", "1:1", "1:1"]);
});

test("não permite que o cliente transforme caminhos relativos em outra pasta", async () => {
	const client = { ...mailbox([7]), namespace: { prefix: "INBOX." } };
	for (const nome of ["inbox", "Financeiro", "INBOX.*"]) {
		await expect(
			lerCaixa(client, "buscar", [{ conta, pasta: nome }]),
		).rejects.toBeInstanceOf(SearchError);
	}
	expect(client.released).toBe(0);
	expect(client.closed).toBe(3);
	await lerCaixa(client, "buscar", [{ conta, pasta: "INBOX.Financeiro" }]);
	expect(client.mailbox.path).toBe("INBOX.Financeiro");
});

test("operações posicionais respeitam o caminho exato em modo somente leitura", async () => {
	const client = {
		...mailbox([7]),
		capabilities: new Map([
			["MOVE", true],
			["SPECIAL-USE", true],
		]),
		async fetchAll() {
			return [{ uid: 7 }];
		},
		async fetchOne() {
			return {
				uid: 7,
				envelope: { subject: "Teste" },
				bodyStructure: { disposition: "attachment", part: "1" },
			};
		},
		async download() {
			return { content: [Buffer.from("arquivo")] };
		},
	};
	const run = (action: string) =>
		lerCaixa(client, action, [uidValidity, "7", "1", pasta, conta]);
	expect(await run("status")).toMatchObject({
		...ref,
		recursosImap: { moveNativo: true, usoEspecial: true, uidPlus: false },
	});
	expect((await run("listar")).mensagens[0]).toMatchObject({ ...ref, uid: 7 });
	expect(await run("ler")).toMatchObject({ ...ref, uid: 7 });
	expect((await run("anexos"))[0].parte).toBe("1");
	expect((await run("baixar")).base64).toBe(
		Buffer.from("arquivo").toString("base64"),
	);
	expect((await run("resposta")).assunto).toBe("Re: Teste");
	expect(client.mailbox.path).toBe(pasta);
	expect(client.released).toBe(6);
	expect(client.closed).toBe(6);
});

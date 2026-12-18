import { expect, test } from "bun:test";
import type { ImapFlow } from "imapflow";
import { organize, OrganizationError } from "../../packages/core/organization";

const transfer = {
	conta: "caixa",
	pasta: "INBOX",
	destino: "Arquivo",
	uidValidity: "42",
	uids: [4, 9],
};
const draft = {
	conta: "caixa",
	pasta: "Minutas",
	de: "pessoa@example.com",
	para: "ana@example.com",
	assunto: "Teste",
	texto: "Dados privados",
};
const edit = { ...draft, destino: "Papelera", uidValidity: "42", uid: 4 };

function fixture() {
	const events: string[] = [];
	const flags = new Set(["\\Draft"]);
	const part = { type: "text/plain" };
	const folders = [
		{ path: "INBOX" },
		{ path: "Arquivo" },
		{ path: "Minutas", flags: new Set(["\\Drafts"]) },
		{ path: "Papelera", specialUse: "\\Trash", specialUseSource: "extension" },
		{ path: "Trash", specialUse: "\\Trash", specialUseSource: "name" },
		{ path: "Drafts", specialUse: "\\Drafts", specialUseSource: "name" },
		{ path: "Bloqueada", flags: new Set(["\\Noselect"]) },
	];
	const calls = {
		message: "",
		validity: 72n,
		failMove: false,
		failAppend: false,
	};
	const mock = {
		mailbox: { path: "", readOnly: true, uidValidity: 42n },
		capabilities: new Map([["MOVE", true]]),
		async list() {
			return folders;
		},
		async status(path) {
			return { path, uidValidity: calls.validity };
		},
		async getMailboxLock(path, { readOnly }) {
			events.push(readOnly ? "EXAMINE" : "SELECT");
			this.mailbox = { path, readOnly, uidValidity: 42n };
			return { release: () => events.push("release") };
		},
		async fetchAll(range, fields, options) {
			events.push("FETCH " + range);
			expect(options).toEqual({ uid: true });
			expect(fields).toEqual({
				envelope: true,
				flags: true,
				...(this.mailbox.path === "Minutas" && { bodyStructure: true }),
			});
			return range
				.split(",")
				.map(Number)
				.filter((uid) => uid === 4 || uid === 9)
				.reverse()
				.map((uid) => ({
					uid,
					flags,
					bodyStructure: part,
					source: "não divulgar",
					envelope: {
						subject: "Teste " + uid,
						from: [{ address: "teste@example.com" }],
					},
				}));
		},
		async messageMove(range, path, opts) {
			events.push("MOVE " + range + " " + path);
			expect(opts).toEqual({ uid: true });
			if (calls.failMove) throw Error("dados privados do servidor");
			return {
				uidMap: new Map([
					[4, 20],
					[9, 21],
				]),
				uidValidity: 72n,
			};
		},
		async append(path, content, flags) {
			events.push("APPEND " + path);
			expect(flags).toEqual(["\\Draft"]);
			if (calls.failAppend) return false;
			calls.message = content.toString();
			return { uidValidity: 42n, uid: 57 };
		},
		async mailboxCreate(path) {
			events.push("CREATE " + path);
			return { created: true, path };
		},
	};
	const client = mock as unknown as ImapFlow;
	const approval = {
		confirmar: true,
		validar: async () => {
			events.push("validar");
		},
	};
	return { client, approval, events, calls, flags, part, folders };
}

test("criação só no caminho exato aprovado e após validação", async () => {
	const { client, approval, events } = fixture();
	const args = { conta: "caixa", pasta: "Pessoal" };
	const previa = await organize(client, "criar_pasta", args);
	expect(previa).toEqual(args);
	expect(events).toEqual([]);
	await organize(client, "criar_pasta", { ...args, ...approval, previa });
	expect(events).toEqual(["validar", "CREATE Pessoal"]);
	for (const pasta of ["Arquivo", "A\nB", "%", "Outra"]) {
		await expect(
			organize(client, "criar_pasta", { ...args, ...approval, previa, pasta }),
		).rejects.toThrow(OrganizationError);
	}
	client.namespace = { prefix: "INBOX.", delimiter: "." };
	await expect(
		organize(client, "criar_pasta", { ...args, ...approval }),
	).rejects.toThrow("prefixo");
	expect(events).toHaveLength(2);
});

test("não cria pastas pai implícitas ao pedir uma subpasta", async () => {
	const { client, approval, events } = fixture();
	client.namespace = { prefix: "", delimiter: "/" };
	const create = async (pasta: string) => {
		const input = { conta: "caixa", pasta };
		const previa = await organize(client, "criar_pasta", input);
		return organize(client, "criar_pasta", { ...approval, ...input, previa });
	};
	await expect(create("Inexistente/Filha")).rejects.toThrow("pasta pai");
	await expect(create("Arquivo//Filha")).rejects.toThrow("Caminho");
	await create("Arquivo/Filha");
	expect(events).toEqual(["validar", "CREATE Arquivo/Filha"]);
});

test("interrompe a movimentação se o destino ou a origem mudar durante a confirmação", async () => {
	const { client, approval, events } = fixture();
	const previa = await organize(client, "mover_mensagens", transfer);
	let n = 0;
	client.status = async () => ({
		path: "Arquivo",
		uidValidity: ++n === 2 ? 73n : 72n,
	});
	await expect(
		organize(client, "mover_mensagens", { ...transfer, previa, ...approval }),
	).rejects.toThrow("UIDVALIDITY");
	await expect(
		organize(client, "mover_mensagens", {
			...transfer,
			previa,
			...approval,
			validar: async () => {
				if (client.mailbox) client.mailbox.uidValidity = 99n;
			},
		}),
	).rejects.toThrow("UIDVALIDITY");
	expect(events.filter((e) => e.startsWith("MOVE"))).toHaveLength(0);
});

test("prévia de lote só busca envelopes e execução devolve os novos UIDs", async () => {
	const { client, approval, events } = fixture();
	const previa = await organize(client, "mover_mensagens", transfer);
	expect(events).toEqual(["EXAMINE", "FETCH 4,9", "release"]);
	expect(previa.destinoUidValidity).toBe("72");
	expect(previa.mensagens?.[0]).toEqual({
		conta: "caixa",
		pasta: "INBOX",
		uidValidity: "42",
		uid: 4,
		de: ["teste@example.com"],
		assunto: "Teste 4",
	});
	expect(JSON.stringify(previa)).not.toContain("não divulgar");
	const result = await organize(client, "mover_mensagens", {
		...transfer,
		...approval,
		previa,
	});
	expect(events.slice(3)).toEqual([
		"SELECT",
		"FETCH 4,9",
		"validar",
		"MOVE 4,9 Arquivo",
		"release",
	]);
	expect(result.novosUids).toEqual([
		{ uid: 4, novoUid: 20 },
		{ uid: 9, novoUid: 21 },
	]);
	expect(JSON.stringify(result)).toContain('"destinoUidValidity":"72"');
});

test("valida todas as mensagens, as duas pastas e a autorização de novo antes de mover", async () => {
	const { client, approval, events, calls } = fixture();
	const previa = await organize(client, "mover_mensagens", transfer);
	for (const data of [
		{ uids: [9, 9] },
		{ uids: [] },
		{ uids: [4, 0] },
		{ uids: [4, 4294967296] },
		{ uids: [4, 5] },
		{ uids: [4] },
		{ uidValidity: "45" },
		{ destino: "INBOX" },
		{ destino: "Arquivo2" },
		{ destino: "Bloqueada" },
		{ pasta: "inbox" },
		{ validar: undefined },
		{ previa: undefined },
		{
			previa: {
				...previa,
				mensagens: previa.mensagens?.map((m) => ({ ...m, conta: "outra" })),
			},
		},
		{
			previa: {
				...previa,
				mensagens: previa.mensagens?.map((m) => ({ ...m, assunto: "Outro" })),
			},
		},
		{ validar: async () => false },
	]) {
		await expect(
			organize(client, "mover_mensagens", {
				...transfer,
				...approval,
				previa,
				...data,
			}),
		).rejects.toThrow(OrganizationError);
	}
	calls.validity = 73n;
	await expect(
		organize(client, "mover_mensagens", { ...transfer, ...approval, previa }),
	).rejects.toThrow("UIDVALIDITY");
	client.capabilities.clear();
	await expect(
		organize(client, "mover_mensagens", { ...transfer, ...approval }),
	).rejects.toThrow("MOVE nativo");
	expect(events.filter((e) => e.startsWith("MOVE"))).toHaveLength(0);
	expect(events.filter((e) => e === "release")).toHaveLength(
		events.filter((e) => e === "SELECT" || e === "EXAMINE").length,
	);
});

test("lixeira e restauração só com operação explícita e uso especial declarado", async () => {
	const { client, approval, events } = fixture();
	const trash = { ...transfer, ...approval, destino: "Papelera" };
	const restore = { ...transfer, ...approval, pasta: "Papelera" };
	await expect(
		organize(client, "mover_para_lixeira", { ...trash, destino: "Trash" }),
	).rejects.toThrow("lixeira");
	await expect(
		organize(client, "restaurar", { ...restore, pasta: "Trash" }),
	).rejects.toThrow("lixeira");
	await expect(organize(client, "mover_mensagens", trash)).rejects.toThrow(
		"lixeira",
	);
	await expect(organize(client, "mover_mensagens", restore)).rejects.toThrow(
		"lixeira",
	);
	for (const [op, args] of [
		["mover_para_lixeira", trash],
		["restaurar", restore],
	] as const) {
		const previa = await organize(client, op, { ...args, confirmar: false });
		await organize(client, op, { ...args, previa });
	}
	expect(events.filter((e) => e.startsWith("MOVE"))).toEqual([
		"MOVE 4,9 Papelera",
		"MOVE 4,9 Arquivo",
	]);
});

test("sem SPECIAL-USE, o dono pode definir caminhos exatos para lixeira e rascunhos", async () => {
	const { client, approval, events, folders } = fixture();
	folders.splice(2, 2, { path: "Minutas" }, { path: "Papelera" });
	const especiais = { rascunhos: "Minutas", lixeira: "Papelera" };
	const trash = { ...transfer, destino: "Papelera" };
	const restore = { ...transfer, pasta: "Papelera" };
	for (const [action, args] of [
		["mover_para_lixeira", trash],
		["restaurar", restore],
		["salvar_rascunho", draft],
		["editar_rascunho", edit],
	] as const) {
		await expect(organize(client, action, args)).rejects.toThrow(
			OrganizationError,
		);
		const previa = await organize(client, action, { ...args, especiais });
		await expect(
			organize(client, action, { ...args, ...approval, previa }),
		).rejects.toThrow(OrganizationError);
		await organize(client, action, { ...args, ...approval, especiais, previa });
	}
	for (const args of [trash, restore]) {
		await expect(
			organize(client, "mover_mensagens", { ...args, especiais }),
		).rejects.toThrow("lixeira");
	}
	expect(events.filter((e) => /^(APPEND|MOVE)/.test(e))).toEqual([
		"MOVE 4,9 Papelera",
		"MOVE 4,9 Arquivo",
		"APPEND Minutas",
		"APPEND Minutas",
		"MOVE 4 Papelera",
	]);
});

test("uma marcação que aparece entre a prévia e a aprovação impede qualquer gravação", async () => {
	const { client, approval, events, folders } = fixture();
	folders.splice(2, 2, { path: "Minutas" }, { path: "Papelera" });
	const args = {
		...edit,
		especiais: { rascunhos: "Minutas", lixeira: "Papelera" },
	};
	const previa = await organize(client, "editar_rascunho", args);
	for (const conflict of [
		{ path: "Outra", flags: new Set(["\\trash"]) },
		{ path: "Outra", specialUse: "\\Drafts", specialUseSource: "extension" },
		{ path: "Papelera", flags: new Set(["\\Sent"]) },
	]) {
		folders.push(conflict);
		await expect(
			organize(client, "editar_rascunho", { ...args, previa, ...approval }),
		).rejects.toThrow("marcações");
		folders.pop();
	}
	folders.splice(3, 1);
	await expect(
		organize(client, "editar_rascunho", { ...args, previa, ...approval }),
	).rejects.toThrow("marcações");
	expect(events).toEqual(["EXAMINE", "FETCH 4", "release"]);
});

test("rejeita papéis inválidos ou que tentam substituir os do servidor", async () => {
	const { client, events, folders } = fixture();
	folders.splice(
		2,
		2,
		{ path: "Minutas" },
		{ path: "Papelera", flags: new Set(["\\Sent"]) },
	);
	for (const especiais of [
		{ lixeira: "INBOX" },
		{ lixeira: "Bloqueada" },
		{ lixeira: "Inexistente" },
		{ lixeira: "Papelera" },
		{ rascunhos: "Minutas", lixeira: "Minutas" },
		{ rascunhos: "minutas" },
	]) {
		await expect(
			organize(client, "mover_mensagens", { ...transfer, especiais }),
		).rejects.toThrow("marcações");
	}
	expect(events).toEqual([]);
});

test("salva rascunho MIME sem enviar e sem incluir o corpo na prévia", async () => {
	const { client, approval, events, calls } = fixture();
	const previa = await organize(client, "salvar_rascunho", draft);
	expect(JSON.stringify(previa)).not.toContain(draft.texto);
	expect(events).toEqual(["EXAMINE", "release"]);
	const result = await organize(client, "salvar_rascunho", {
		...draft,
		previa,
		...approval,
	});
	expect(result.uid).toBe(57);
	expect(events.slice(2)).toEqual([
		"SELECT",
		"validar",
		"APPEND Minutas",
		"release",
	]);
	expect(calls.message).toContain("From: " + draft.de);
	expect(calls.message).toContain("To: " + draft.para);
	expect(calls.message).toContain("Content-Type: text/plain");
	expect(calls.message).toContain(draft.texto);
});

test("rascunho aprovado preserva os bytes do anexo no APPEND", async () => {
	const { client, approval, calls } = fixture();
	const previa = await organize(client, "salvar_rascunho", draft);
	const content = Buffer.from("%PDF-1.4\n%teste\n%%EOF");
	await organize(client, "salvar_rascunho", {
		...draft,
		previa,
		...approval,
		getAttachments: () => [
			{ filename: "teste.pdf", contentType: "application/pdf", content },
		],
	});
	expect(calls.message).toContain("Content-Type: application/pdf");
	expect(calls.message).toContain(content.toString("base64"));
});

test("edição recusa pasta inferida, anexos, flag ausente e servidor sem MOVE antes de gravar", async () => {
	const { client, approval, events, flags, part } = fixture();
	const args = { ...edit, ...approval };
	await expect(
		organize(client, "editar_rascunho", { ...args, pasta: "Drafts" }),
	).rejects.toThrow("rascunhos");
	await expect(
		organize(client, "editar_rascunho", { ...args, destino: "Arquivo" }),
	).rejects.toThrow("lixeira");
	flags.clear();
	await expect(organize(client, "editar_rascunho", args)).rejects.toThrow(
		"marcada",
	);
	flags.add("\\Draft");
	part.type = "multipart/mixed";
	await expect(organize(client, "editar_rascunho", args)).rejects.toThrow(
		"webmail",
	);
	client.capabilities.clear();
	await expect(organize(client, "editar_rascunho", args)).rejects.toThrow(
		"MOVE nativo",
	);
	expect(events).not.toContain("validar");
});

test("na edição só move o original depois de APPEND e de nova validação", async () => {
	const { client, approval, events, calls } = fixture();
	const previa = await organize(client, "editar_rascunho", edit);
	const args = { ...edit, ...approval, previa };
	calls.failAppend = true;
	await expect(organize(client, "editar_rascunho", args)).rejects.toThrow(
		"Gravação",
	);
	expect(events).not.toContain("MOVE 4 Papelera");
	calls.failAppend = false;
	const result = await organize(client, "editar_rascunho", args);
	expect(result.uid).toBe(57);
	expect(result.novosUids).toEqual([{ uid: 4, novoUid: 20 }]);
	expect(events.slice(-5)).toEqual([
		"validar",
		"APPEND Minutas",
		"validar",
		"MOVE 4 Papelera",
		"release",
	]);
	calls.failMove = true;
	const partial = await organize(client, "editar_rascunho", args);
	expect(partial.parcial).toBe(true);
	expect(partial.uid).toBe(57);
	expect(partial.estado).toContain("rascunho salvo");
	expect(JSON.stringify(partial)).not.toContain("dados privados");
});

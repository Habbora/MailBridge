import { expect, test } from "bun:test";
import { ImapFlow } from "imapflow";
import { lerCaixa } from "../../packages/core/mail";
import { organize } from "../../packages/core/organization";

test("ImapFlow usa EXAMINE na prévia e UID MOVE nativo sem COPY, STORE ou EXPUNGE", async () => {
	const commands: string[] = [];
	let move = true;
	let buffer = "";
	const capabilities = () =>
		"IMAP4rev1 UIDPLUS SPECIAL-USE" + (move ? " MOVE" : "");
	const server = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open(socket) {
				buffer = "";
				socket.write("* PREAUTH [CAPABILITY " + capabilities() + "] ready\r\n");
			},
			data(socket, bytes) {
				const lines = (buffer + bytes.toString()).split("\r\n");
				buffer = lines.pop()!;
				for (const line of lines) {
					const [tag, ...parts] = line.split(" ");
					const cmd = parts.join(" ").toUpperCase();
					commands.push(cmd);
					let reply = "";
					let code = "";
					if (cmd === "CAPABILITY")
						reply = "* CAPABILITY " + capabilities() + "\r\n";
					if (cmd === 'LIST "" ""') reply = '* LIST (\\Noselect) "/" ""\r\n';
					else if (cmd.startsWith("LIST "))
						reply =
							'* LIST (\\HasNoChildren) "/" "INBOX"\r\n* LIST (\\HasNoChildren \\Trash) "/" "Papelera"\r\n';
					if (cmd.startsWith("STATUS "))
						reply = '* STATUS "Papelera" (UIDVALIDITY 82)\r\n';
					if (cmd.startsWith("EXAMINE ") || cmd.startsWith("SELECT ")) {
						reply =
							"* FLAGS (\\Seen \\Deleted)\r\n* 2 EXISTS\r\n* OK [UIDVALIDITY 42] valid\r\n* OK [UIDNEXT 5] next\r\n";
						code = cmd.startsWith("EXAMINE ")
							? "[READ-ONLY] "
							: "[READ-WRITE] ";
					}
					if (cmd.startsWith("UID FETCH "))
						reply =
							'* 2 FETCH (UID 4 FLAGS () ENVELOPE (NIL "Teste" (("Teste" NIL "teste" "example.com")) NIL NIL NIL NIL NIL NIL NIL))\r\n';
					if (cmd.startsWith("UID MOVE ")) {
						reply = "* 2 EXPUNGE\r\n";
						code = "[COPYUID 82 4 23] ";
					}
					if (cmd === "LOGOUT") reply = "* BYE test\r\n";
					socket.write(reply + tag + " OK " + code + "completed\r\n");
				}
			},
		},
	});
	const run = (extra = {}) =>
		lerCaixa(
			new ImapFlow({
				host: "127.0.0.1",
				port: server.port,
				secure: false,
				doSTARTTLS: false,
				logger: false,
				disableAutoIdle: true,
				socketTimeout: 3000,
			}),
			"mover_para_lixeira",
			[
				{
					conta: "caixa",
					pasta: "INBOX",
					uidValidity: "42",
					uids: [4],
					destino: "Papelera",
					...extra,
				},
			],
		);
	try {
		const previa = await run();
		expect(commands).toContain("EXAMINE INBOX");
		expect(commands.join(" ")).not.toMatch(/SELECT |UID MOVE |BODY|RFC822/);
		const approval = {
			previa,
			confirmar: true,
			validar: async () => {
				commands.push("VALIDAR");
			},
		};
		const result = await run(approval);
		expect(result.novosUids).toEqual([{ uid: 4, novoUid: 23 }]);
		expect(result.destinoUidValidity).toBe("82");
		expect(commands).toContain("SELECT INBOX");
		expect(commands.slice(-3)).toEqual([
			"VALIDAR",
			"UID MOVE 4 PAPELERA",
			"LOGOUT",
		]);
		move = false;
		await expect(run(approval)).rejects.toThrow("MOVE nativo");
		expect(commands.filter((cmd) => cmd.startsWith("UID MOVE"))).toHaveLength(
			1,
		);
		expect(commands.join(" ")).not.toMatch(/\b(COPY|STORE|EXPUNGE|CLOSE)\b/);
	} finally {
		server.stop(true);
	}
}, 12000);

const transfer = {
	conta: "caixa",
	pasta: "INBOX",
	destino: "Arquivo",
	uidValidity: "42",
	uids: [4],
};
test("ImapFlow preserva o nome com espaços e distingue CREATE aceito, existente e negado", async () => {
	const folder = "Newsletters e Ofertas";
	const sent: string[] = [];
	let response = "OK created";
	let buffer = "";
	const server = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open(socket) {
				buffer = "";
				socket.write("* PREAUTH [CAPABILITY IMAP4rev1] ready\r\n");
			},
			data(socket, bytes) {
				const lines = (buffer + bytes.toString()).split("\r\n");
				buffer = lines.pop()!;
				for (const line of lines) {
					const [tag, ...parts] = line.split(" ");
					const cmd = parts.join(" ");
					if (cmd === "CAPABILITY") socket.write("* CAPABILITY IMAP4rev1\r\n");
					if (cmd === 'LIST "" ""')
						socket.write('* LIST (\\Noselect) "/" ""\r\n');
					else if (cmd.startsWith("LIST "))
						socket.write('* LIST () "/" "INBOX"\r\n');
					if (cmd === "LOGOUT") socket.write("* BYE test\r\n");
					const create = cmd.startsWith("CREATE ");
					if (create) sent.push(cmd);
					socket.write(
						tag + " " + (create ? response : "OK completed") + "\r\n",
					);
				}
			},
		},
	});
	const previa = { conta: "caixa", pasta: folder };
	const run = () =>
		lerCaixa(
			new ImapFlow({
				host: "127.0.0.1",
				port: server.port,
				secure: false,
				doSTARTTLS: false,
				logger: false,
				disableAutoIdle: true,
				socketTimeout: 3000,
			}),
			"criar_pasta",
			[{ ...previa, previa, confirmar: true, validar: async () => true }],
		);
	try {
		expect(await run()).toEqual({ ...previa, estado: "Pasta criada." });
		response = "NO [ALREADYEXISTS] private detail";
		await expect(run()).rejects.toMatchObject({
			code: "FOLDER_ALREADY_EXISTS",
		});
		response = "NO [NOPERM] private detail";
		await expect(run()).rejects.toMatchObject({ code: "IMAP_CREATE_DENIED" });
		expect(sent).toEqual(Array(3).fill('CREATE "Newsletters e Ofertas"'));
	} finally {
		server.stop(true);
	}
}, 12000);
const approval = { confirmar: true, validar: async () => true };

type Folder = {
	path: string;
	flags?: Set<string>;
	specialUse?: string;
	delimiter?: string;
};
function server(extra: Folder[]) {
	const folders: Folder[] = [{ path: "INBOX" }, { path: "Arquivo" }, ...extra];
	const moved: string[] = [];
	const opened: string[] = [];
	const client = {
		connect: async () => {},
		logout: async () => {},
		capabilities: new Map([["MOVE", true]]),
		list: async () => folders,
		status: async (path: string) => ({ path, uidValidity: 42n }),
		getMailboxLock(this: { mailbox: object }, path: string, options: object) {
			opened.push(path);
			this.mailbox = {
				path,
				...options,
				uidValidity: 42n,
				uidNext: 5,
				exists: 1,
			};
			return { release() {} };
		},
		search: async () => [4],
		fetchAll: async () => [{ uid: 4 }],
		messageMove: async (_range: string, path: string) => {
			moved.push(path);
			return { uidValidity: 42n, uidMap: new Map([[4, 7]]) };
		},
	} as unknown as ImapFlow;
	return { client, folders, opened, moved };
}

test("movimentação comum não usa lixeira por nome, marca, configuração ou subpasta", async () => {
	const paths: Folder[] = [
		{ path: "INBOX.ＬＩＸＥＩＲＡ.Hoje" },
		{ path: "Itens excluidos" },
		{ path: "Deleted Items/2026" },
		{ path: "Caixa:Lixo", delimiter: ":" },
		{ path: "Descarte", flags: new Set(["\\tRaSh"]) },
		{ path: "Descarte:2026:Janeiro", delimiter: ":" },
		{ path: "Resíduos", specialUse: "\\Trash" },
		{ path: "Resíduos/2026" },
	];
	const { client, opened } = server(paths);
	for (const { path } of paths) {
		for (const change of [{ pasta: path }, { destino: path }]) {
			await expect(
				organize(client, "mover_mensagens", { ...transfer, ...change }),
			).rejects.toThrow("lixeira");
		}
	}
	expect(opened).toEqual([]);
	const manual = server([{ path: "Remoções" }, { path: "Remoções/Antigas" }]);
	await expect(
		organize(manual.client, "mover_mensagens", {
			...transfer,
			destino: "Remoções/Antigas",
			especiais: { lixeira: "Remoções" },
		}),
	).rejects.toThrow("lixeira");
	expect(manual.opened).toEqual([]);
});

test("a criação não usa a lixeira real nem filhas de pastas reservadas", async () => {
	const { client } = server([
		{ path: "Descarte", delimiter: ":", specialUse: "\\Trash" },
	]);
	let writes = 0;
	client.mailboxCreate = async (path) => {
		writes++;
		return { path: String(path), created: true };
	};
	for (const pasta of [
		"Descarte:Boletins",
		"Lixeira:Boletins",
		"MBVault-reservada:Boletins",
	]) {
		const previa = { conta: "caixa", pasta };
		await expect(
			organize(client, "criar_pasta", { ...previa, previa, ...approval }),
		).rejects.toThrow();
	}
	expect(writes).toBe(0);
});

test("revalida as marcações e o MOVE nativo durante a execução", async () => {
	const { client, folders, moved } = server([]);
	const previa = await organize(client, "mover_mensagens", transfer);
	const input = { ...transfer, ...approval, previa };
	const fetch = client.fetchAll;
	client.fetchAll = async (...args) => {
		folders[1].flags = new Set(["\\Trash"]);
		return fetch.apply(client, args);
	};
	await expect(organize(client, "mover_mensagens", input)).rejects.toThrow(
		"lixeira",
	);
	client.fetchAll = fetch;
	folders[1].flags = undefined;
	await expect(
		organize(client, "mover_mensagens", {
			...input,
			validar: async () => {
				client.capabilities.clear();
			},
		}),
	).rejects.toThrow("MOVE nativo");
	expect(moved).toEqual([]);
});

test("busca e restauração usam Lixeira sem divulgar caminhos privados nem aceitar acessos cruzados", async () => {
	const virtual = "MBVault-" + "a".repeat(32);
	const path = "INBOX." + virtual;
	const other = "INBOX.MBVault-" + "b".repeat(32);
	const { client, moved, opened, folders } = server([
		{ path },
		{ path: other },
		{ path: "INBOX.Fim", flags: new Set(["\\Trash"]) },
		{ path: "INBOX.Fim.Antigas" },
	]);
	client.namespace = { prefix: "INBOX.", delimiter: "." };
	const scope = { conta: transfer.conta, virtual, pasta: "Lixeira" };
	const list = await lerCaixa(client, "listar_pastas", [
		{ ...scope, pastas: ["Lixeira", ...folders.map((f) => f.path)] },
	]);
	expect(list.pastas.map((f) => f.pasta)).toEqual([
		"INBOX",
		"Arquivo",
		"Lixeira",
	]);
	for (const pasta of [path, other, "INBOX.Fim", "INBOX.Fim.Antigas"]) {
		await expect(
			lerCaixa(client, "buscar", [{ ...scope, pasta }]),
		).rejects.toThrow("Pasta indisponível");
		await expect(
			organize(client, "restaurar", {
				...transfer,
				...scope,
				pasta,
				destino: "INBOX",
			}),
		).rejects.toThrow();
	}
	expect(opened).toEqual([]);
	const result = await lerCaixa(client, "buscar", [scope]);
	expect(result.mensagens[0]).toMatchObject({
		pasta: "Lixeira",
		uid: 4,
		uidValidity: "42",
	});
	const restore = { ...transfer, ...scope, destino: "INBOX" };
	const previa = await organize(client, "restaurar", restore);
	const restored = await organize(client, "restaurar", {
		...restore,
		previa,
		...approval,
	});
	expect(restored.mensagens?.[0].pasta).toBe("Lixeira");
	expect(restored.novosUids).toEqual([{ uid: 4, novoUid: 7 }]);
	expect(JSON.stringify([list, result, previa, restored])).not.toMatch(
		/MBVault|virtual/i,
	);
	expect(opened).toEqual([path, path, path]);
	expect(moved).toEqual(["INBOX"]);
	client.getMailboxLock = async () => {
		throw Error("Access denied " + path);
	};
	await expect(lerCaixa(client, "buscar", [scope])).rejects.toThrow(
		/^Pasta indisponível\.$/,
	);
	await expect(organize(client, "restaurar", restore)).rejects.toThrow(
		/^O servidor não confirmou a operação IMAP\./,
	);
});

test("lixeira recusa armazenamento especial ou ambíguo, inclusive depois do CREATE", async () => {
	const virtual = "MBVault-" + "a".repeat(32);
	const { client, folders, opened, moved } = server([]);
	const trash = { ...transfer, destino: "Lixeira", virtual };
	const previa = await organize(client, "mover_para_lixeira", trash);
	client.mailboxCreate = async (path) => {
		folders.push({ path: String(path), flags: new Set(["\\Trash"]) });
		return { path: String(path), created: true };
	};
	await expect(
		organize(client, "mover_para_lixeira", { ...trash, ...approval, previa }),
	).rejects.toThrow("Lixeira indisponível");
	expect(moved).toEqual([]);
	const read = () =>
		lerCaixa(client, "buscar", [
			{ conta: transfer.conta, virtual, pasta: "Lixeira" },
		]);
	await expect(read()).rejects.toThrow("Pasta indisponível");
	folders.pop();
	folders.push({ path: virtual }, { path: virtual });
	await expect(read()).rejects.toThrow("Pasta indisponível");
	expect(opened).toEqual(["INBOX", "INBOX"]);
});

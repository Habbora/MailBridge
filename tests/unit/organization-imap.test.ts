import { expect, test } from "bun:test";
import { ImapFlow } from "imapflow";
import { lerCaixa } from "../../packages/core/mail";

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

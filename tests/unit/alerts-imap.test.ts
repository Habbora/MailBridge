import { test, expect } from "bun:test";
import { ImapFlow } from "imapflow";
import { lerCaixa } from "../../packages/core/mail";
test("ImapFlow monitora por EXAMINE e preserva a mensagem não lida", async () => {
	const commands: string[] = [];
	let seen = false;
	const server = Bun.listen({
		hostname: "127.0.0.1",
		port: 0,
		socket: {
			open(socket) {
				socket.write("* PREAUTH [CAPABILITY IMAP4rev1] test ready\r\n");
			},
			data(socket, bytes) {
				for (const line of bytes.toString().split("\r\n").filter(Boolean)) {
					const [tag, ...parts] = line.split(" ");
					const cmd = parts.join(" ").toUpperCase();
					commands.push(cmd);
					let reply = "";
					if (cmd.startsWith("CAPABILITY"))
						reply = "* CAPABILITY IMAP4rev1\r\n";
					if (cmd.startsWith("LIST"))
						reply = '* LIST (\\HasNoChildren) "/" "INBOX"\r\n';
					if (cmd.startsWith("EXAMINE"))
						reply =
							"* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 2] test\r\n* OK [UIDNEXT 16] test\r\n";
					if (
						cmd.includes("STORE") ||
						cmd.includes("BODY[") ||
						cmd.includes("RFC822.TEXT")
					)
						seen = true;
					if (cmd.startsWith("UID SEARCH"))
						reply = "* SEARCH" + (seen ? "" : " 15") + "\r\n";
					if (cmd.startsWith("UID FETCH"))
						reply =
							'* 1 FETCH (UID 15 INTERNALDATE "01-Jan-2026 00:00:00 +0000" ENVELOPE (NIL "Vencimento ficticio" (("Teste" NIL "teste" "example.com")) NIL NIL NIL NIL NIL NIL NIL))\r\n';
					if (cmd.startsWith("LOGOUT")) reply = "* BYE test\r\n";
					socket.write(
						reply +
							tag +
							" OK " +
							(cmd.startsWith("EXAMINE") ? "[READ-ONLY] " : "") +
							"completed\r\n",
					);
				}
			},
		},
	});
	const client = () =>
		new ImapFlow({
			host: "127.0.0.1",
			port: server.port,
			secure: false,
			doSTARTTLS: false,
			logger: false,
			disableAutoIdle: true,
			socketTimeout: 3000,
		});
	try {
		const result = await lerCaixa(client(), "monitor", [
			"test",
			{
				assuntos: ["vencimento"],
				remetentes: [],
				cursor: { uidValidity: "2", uid: 14 },
			},
		]);
		expect(result.alerts[0].assunto).toBe("Vencimento ficticio");
		expect(commands.some((cmd) => cmd.startsWith("EXAMINE"))).toBe(true);
		expect(commands.some((cmd) => cmd.includes("UID SEARCH UID 15:15"))).toBe(
			true,
		);
		expect(commands.filter((cmd) => cmd.startsWith("UID FETCH"))).toHaveLength(
			1,
		);
		expect(commands.join(" ")).not.toMatch(/BODY|STORE|RFC822/);
		const page = await lerCaixa(client(), "buscar", [
			{
				conta: "test",
				pasta: "INBOX",
				uidValidity: "2",
				aposUid: 14,
				desde: "2025-12-31T21:00-03:00",
				antes: "2026-01-01T00:01:00Z",
			},
		]);
		expect(page.mensagens).toMatchObject([
			{
				conta: "test",
				pasta: "INBOX",
				uidValidity: "2",
				uid: 15,
				assunto: "Vencimento ficticio",
			},
		]);
		expect(page.proximoCursor).toBeNull();
		expect(commands.join(" ")).not.toMatch(/BODY|STORE|RFC822|SELECT /);
		const verify = client();
		try {
			await verify.connect();
			await verify.mailboxOpen("INBOX", { readOnly: true });
			expect(await verify.search({ seen: false }, { uid: true })).toEqual([15]);
		} finally {
			verify.close();
		}
	} finally {
		server.stop(true);
	}
}, 12000);

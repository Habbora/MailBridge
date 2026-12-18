import { expect, test, spyOn } from "bun:test";
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import * as endpoint from "../../packages/core/mail-endpoint";
import { consultar } from "../../packages/core/mail";
import { enviar } from "../../packages/core/providers";

test("login de senha vai aos dois transportes, OAuth e remetente usam o endereço da caixa", async () => {
	const email = "mailbox@example.org";
	const server = spyOn(endpoint, "mailEndpoint").mockResolvedValue({
		host: "127.0.0.1",
		servername: "imap.example.org",
	});
	const stop = Error("stop before socket");
	const connect = spyOn(ImapFlow.prototype, "connect").mockImplementation(
		async function (this: ImapFlow) {
			auth = this.options.auth;
			throw stop;
		},
	);
	let auth: unknown;
	let smtp: unknown;
	let from: unknown;
	const transport = spyOn(nodemailer, "createTransport").mockImplementation(
		((options: { auth: unknown }) => {
			smtp = options.auth;
			return {
				close() {},
				async sendMail(message: { from: string }) {
					from = message.from;
				},
			};
		}) as unknown as typeof nodemailer.createTransport,
	);
	try {
		for (const usuario of [undefined, "", "operador", "EMPRESA\\operador"]) {
			for (const oauth of [true, false]) {
				const credentials = oauth
					? { access_token: "token-test" }
					: { senha: "password-test" };
				const account = {
					email,
					host: "imap.example.org",
					smtp: "smtp.example.org",
					porta: 587,
					usuario,
					...credentials,
				};
				await expect(consultar(account, "status", [])).rejects.toBe(stop);
				await enviar(account, {
					para: email,
					assunto: "teste",
					texto: "teste",
				});
				const expected = oauth
					? { user: email, accessToken: "token-test" }
					: { user: usuario || email, pass: "password-test" };
				expect(auth).toEqual(expected);
				expect(smtp).toEqual(
					oauth ? { type: "OAuth2", ...expected } : expected,
				);
				expect(from).toBe(email);
			}
		}
		expect(connect).toHaveBeenCalledTimes(8);
		expect(transport).toHaveBeenCalledTimes(8);
	} finally {
		server.mockRestore();
		connect.mockRestore();
		transport.mockRestore();
	}
});

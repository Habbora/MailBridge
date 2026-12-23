import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { token } from "../../packages/core/crypto";
import type { SentCopy } from "../../packages/core/models";
import { fixture } from "../fixture";

const email = "financeiro@example.org";
const message = {
	to: "destinatario@example.org",
	subject: "Orçamento reservado",
	text: "Corpo confidencial",
};
const reply = { uid: 7, uidValidity: "1", text: message.text };
const rights = {
	ler: true,
	anexos: false,
	organizar: false,
	apagar: false,
	restaurar: false,
	lixeiraVirtual: true,
	rascunhos: false,
	enviar: true,
	autoEnviar: true,
};

async function setup(...results: (SentCopy | "error" | "rejected")[]) {
	const copies: boolean[] = [];
	const s = await fixture(undefined, false, async (_, draft, saveSent) => {
		copies.push(!!saveSent);
		if (draft.agente === "MailBridge") return;
		const result = results.shift();
		if (result === "rejected")
			throw Object.assign(Error("diagnóstico privado SMTP"), {
				responseCode: 550,
			});
		if (!result || result === "error") throw Error("diagnóstico privado SMTP");
		return result;
	});
	const client = new Client({ name: "send-history", version: "1" });
	const tenant = (await s.repo.tenant(s.admin))!.id;
	async function post(path: string, body: object, key = s.admin, status = 200) {
		const res = await fetch(new URL("/api/" + path, s.url), {
			method: "POST",
			headers: { Authorization: "Bearer " + key },
			body: JSON.stringify(body),
		});
		expect(res.status).toBe(status);
		return res.json();
	}
	async function connect() {
		await post("conta", {
			email,
			senha: token(),
			host: "imap.example.org",
			smtp: "smtp.example.org",
		});
		const { contas } = await post("estado", { screen: "accounts" });
		const account = contas[0].id;
		const { chave } = await post("agente", {
			nome: "Assistente",
			contas: [account],
			pastas: { [account]: ["INBOX", "Sent Items"] },
			permissoes: { [account]: rights },
		});
		await client.connect(
			new StreamableHTTPClientTransport(new URL("mcp", s.url), {
				requestInit: { headers: { Authorization: "Bearer " + chave } },
			}),
		);
		return async (name: string, args: object, error = false) => {
			const result = await client.callTool({
				name,
				arguments: { account, ...args },
			});
			expect(!!result.isError).toBe(error);
			const text = (result.content as { text: string }[])[0].text;
			return error ? text : JSON.parse(text);
		};
	}
	return {
		...s,
		copies,
		connect,
		post,
		history: (key?: string) => post("estado", { screen: "history" }, key),
		used: async () => (await s.repo.platform.summary(tenant)).used.envios,
		cached: async () =>
			(await post("estado", { screen: "usage" })).uso.entradas,
		async stop() {
			await client.close();
			await s.stop();
		},
	};
}

test("Atividade distingue aceite SMTP e cópia de envios diretos, respostas e aprovações", async () => {
	const s = await setup("saved", "existing", "unconfirmed");
	try {
		const call = await s.connect();
		const { id } = await call("propose_email", message);
		const rejected = await call("propose_reply", reply);
		await s.post("decidir", { id: rejected.id, aprovar: false });
		expect((await s.history()).envios).toEqual([]);
		expect(s.copies).toEqual([false]);

		await call("status", { folder: "Sent Items" });
		expect(await s.cached()).toBe(1);
		expect(await call("send_email", message)).toMatchObject({
			status: "Accepted by the SMTP server",
			sentCopy: "saved",
		});
		expect(await s.cached()).toBe(0);
		expect((await call("reply_to_email", reply)).sentCopy).toBe("existing");
		await call("status", { folder: "Sent Items" });
		const decision = { id, aprovar: true };
		expect((await s.post("decidir", decision)).sentCopy).toBe("unconfirmed");
		expect(await s.cached()).toBe(0);
		expect(await call("get_proposal_status", { id })).toMatchObject({
			status: "sent",
			sentCopy: "unconfirmed",
		});
		await s.post("decidir", decision, s.admin, 400);
		expect(s.copies).toEqual([false, true, true, true]);
		expect(await s.used()).toBe(3);

		const { envios, historico } = await s.history();
		const common = {
			id: expect.any(String),
			events: [],
			trackOpens: false,
			sentCopyAt: expect.any(String),
			agente: "Assistente",
			quando: expect.any(String),
			conta: email,
			ok: true,
		};
		const sent = {
			...common,
			para: message.to,
			assunto: message.subject,
			resposta: false,
		};
		expect(envios).toEqual([
			{ ...sent, id, aprovado: true, sentCopy: "unconfirmed" },
			{
				...common,
				para: "autor@example.com",
				assunto: "Re: Teste",
				resposta: true,
				aprovado: false,
				sentCopy: "existing",
			},
			{ ...sent, aprovado: false, sentCopy: "saved" },
		]);

		const user = { email: "colega@example.org", password: token() };
		await s.post("usuarios/criar", { ...user, role: "operator" });
		const { session } = await s.post("login", user);
		expect((await s.history(session)).envios).toEqual([]);
		expect((await s.history(s.other)).envios).toEqual([]);
		const { rows } = await s.pg.query("select payload from audit");
		expect(rows.length).toBeGreaterThan(0);
		const legacy = await s.post("estado", {});
		const otherScreen = await s.post("estado", { screen: "accounts" });
		const outside = JSON.stringify([rows, historico, legacy, otherScreen]);
		for (const value of [message.to, message.subject, message.text])
			expect(outside).not.toContain(value);
	} finally {
		await s.stop();
	}
}, 30000);

test("uma recusa SMTP explícita aparece nas falhas e não equivale a uma devolução", async () => {
	const s = await setup("rejected", "rejected");
	try {
		const call = await s.connect();
		expect(await call("send_email", message, true)).toContain("rejected");
		const { id } = await call("propose_email", message);
		const decision = await s.post(
			"decidir",
			{ id, aprovar: true },
			s.admin,
			502,
		);
		expect(decision.erro).toContain("recusou");
		expect((await call("get_proposal_status", { id })).status).toBe("failed");
		const { messages } = await call("list_sent_emails", { status: "failed" });
		expect(messages).toHaveLength(2);
		for (const sent of messages) {
			expect(sent.smtp).toBe("rejected");
			expect(sent.timeline).toEqual([{ type: "rejected", at: sent.sentAt }]);
			expect(sent.sentCopy).toBeUndefined();
		}
		const { envios } = await s.history();
		expect(envios.every((m) => m.smtpRejected && !m.ok)).toBeTrue();
		expect(JSON.stringify([messages, envios, decision])).not.toContain(
			"diagnóstico privado SMTP",
		);
		expect(await s.used()).toBe(0);
	} finally {
		await s.stop();
	}
}, 30000);

test("falhas SMTP ficam sem confirmação e acessos negados não geram envios", async () => {
	const s = await setup("error", "error");
	try {
		const call = await s.connect();
		await call(
			"send_email",
			{ ...message, account: crypto.randomUUID() },
			true,
		);
		expect((await s.history()).envios).toEqual([]);
		const direct = await call("send_email", message, true);
		expect(direct).toContain("Do not resend");
		const { id } = await call("propose_reply", reply);
		const failure = await s.post(
			"decidir",
			{ id, aprovar: true },
			s.admin,
			502,
		);
		const receipt = await call("get_proposal_status", { id });
		expect(receipt.status).toBe("unknown");
		expect(receipt.sentCopy).toBeUndefined();
		const history = await s.history();
		expect(history.envios).toMatchObject([
			{ ok: false, aprovado: true, resposta: true, para: "autor@example.com" },
			{ ok: false, aprovado: false, resposta: false, para: message.to },
		]);
		expect(history.envios).toHaveLength(2);
		for (const item of history.envios) expect(item.sentCopy).toBeUndefined();
		expect(JSON.stringify([history, direct, failure, receipt])).not.toContain(
			"diagnóstico privado SMTP",
		);
		expect(s.copies).toEqual([false, true, true]);
		expect(await s.used()).toBe(0);
	} finally {
		await s.stop();
	}
}, 30000);

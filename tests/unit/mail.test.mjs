import { test, spyOn } from "bun:test";
import assert from "node:assert/strict";
import { lerCaixa } from "../../packages/core/mail.ts";
function fake(readOnly = true) {
	return {
		mailbox: { exists: 19, readOnly, uidValidity: 42n, uidNext: 23 },
		async connect() {},
		async logout() {
			this.done = true;
		},
		async getMailboxLock(name, options) {
			assert.equal(name, "INBOX");
			assert.deepEqual(options, { readOnly: true });
			return {
				release: () => {
					this.released = true;
				},
			};
		},
		async fetchAll(range) {
			assert.equal(range, "10:19");
			return [{ uid: 20, envelope: { subject: "Teste" } }];
		},
		async fetchOne(uid, fields, options) {
			assert.equal(uid, 20);
			assert.equal(options.uid, true);
			return {
				uid,
				bodyStructure: {
					type: "multipart/mixed",
					childNodes: [
						{ type: "text/plain", part: "1", disposition: "attachment" },
						{ type: "text/html", part: "2" },
						{ type: "text/plain", part: "3" },
					],
				},
			};
		},
		async download(uid, part, options) {
			assert.equal(part, "3");
			assert.equal(options.maxBytes, 16384);
			return { content: [Buffer.alloc(20000, 65)] };
		},
	};
}
test("status não lê conteúdos", async () => {
	const c = fake();
	delete c.fetchAll;
	delete c.fetchOne;
	assert.deepEqual(await lerCaixa(c, "status"), {
		total: 19,
		uidValidity: "42",
		uidNext: 23,
	});
	assert.ok(c.released && c.done);
});
test("lista apenas a janela de 10", async () => {
	assert.equal((await lerCaixa(fake(), "listar")).mensagens[0].uid, 20);
});
test("recusa caixa que não abriu em somente leitura", async () => {
	const c = fake(false);
	await assert.rejects(lerCaixa(c, "listar"), /somente leitura/);
	assert.ok(c.released && c.done);
});
test("não lê mensagem de UIDVALIDITY antiga", async () => {
	await assert.rejects(lerCaixa(fake(), "ler", ["41", "20"]), /UIDVALIDITY/);
});
test("limita texto e não baixa anexo/HTML", async () => {
	const r = await lerCaixa(fake(), "ler", ["42", "20"]);
	assert.equal(r.trecho.length, 16384);
	assert.equal(r.truncado, true);
});
test("não há comando de exclusão permanente", async () => {
	await assert.rejects(lerCaixa(fake(), "delete", ["42", "20"]), /inválido/);
});

test("busca por remetente, assunto, texto, datas e não lidas limita aos 30 últimos UIDs", async () => {
	const c = fake();
	c.search = async (q, opts) => {
		assert.deepEqual(opts, { uid: true, strict: true });
		assert.equal(q.from, "ana");
		assert.equal(q.body, "valor");
		assert.equal(q.subject, "nota");
		assert.equal(q.seen, false);
		assert.equal(q.since.toISOString().slice(0, 10), "2026-01-01");
		return Array.from({ length: 40 }, (_, i) => i + 1);
	};
	c.fetchAll = async (range, fields, opts) => {
		assert.equal(range.split(",").length, 30);
		assert(range.startsWith("11,"));
		assert.equal(opts.uid, true);
		return range.split(",").map((uid) => ({ uid: Number(uid) }));
	};
	const result = await lerCaixa(c, "buscar", [
		{
			de: "ana",
			texto: "valor",
			assunto: "nota",
			desde: "2026-01-01",
			naoLidas: true,
		},
	]);
	assert.equal(result.encontradas, 40);
	assert.equal(result.mensagens[0].uid, 40);
});
test("só baixa partes identificadas como anexo e rejeita excesso de tamanho", async () => {
	const c = fake();
	const [arquivo] = await lerCaixa(c, "anexos", ["42", "20"]);
	assert.equal(arquivo.parte, "1");
	await assert.rejects(lerCaixa(c, "baixar", ["42", "20", "2"]), /ausente/);
	c.download = async () => ({ content: [Buffer.from("teste")] });
	assert.equal(
		(await lerCaixa(c, "baixar", ["42", "20", "1"])).base64,
		"dGVzdGU=",
	);
	c.download = async () => ({ content: [Buffer.alloc(2097153)] });
	await assert.rejects(lerCaixa(c, "baixar", ["42", "20", "1"]), /excede/);
});
test("resposta utiliza Reply-To e Message-ID", async () => {
	const c = fake();
	c.fetchOne = async () => ({
		uid: 20,
		envelope: {
			subject: "Oi",
			messageId: "<1@example.com>",
			replyTo: [{ address: "ana@example.com" }],
		},
	});
	assert.deepEqual(await lerCaixa(c, "resposta", ["42", "20"]), {
		para: "ana@example.com",
		assunto: "Re: Oi",
		referencia: "<1@example.com>",
	});
});
test("OAuth usa PKCE, rejeita repetição de estado e renova os dois provedores", async () => {
	const { fluxo, renovar } = await import("../../packages/core/providers.ts");
	const env = [
		"GOOGLE_CLIENT_ID",
		"GOOGLE_CLIENT_SECRET",
		"MICROSOFT_CLIENT_ID",
		"MICROSOFT_CLIENT_SECRET",
	].map((k) => [k, process.env[k]]);
	const mock = spyOn(globalThis, "fetch").mockImplementation(
		async (url, opts) => {
			if (
				url ===
				"https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress"
			)
				return Response.json({ emailAddress: "ana@example.com" });
			assert.ok(
				opts.body.has("code_verifier") || opts.body.has("refresh_token"),
			);
			return Response.json({ access_token: "teste", refresh_token: "refresh" });
		},
	);
	try {
		for (const p of ["google", "microsoft"]) {
			process.env[p.toUpperCase() + "_CLIENT_ID"] = "teste";
			process.env[p.toUpperCase() + "_CLIENT_SECRET"] = "teste";
			const f = fluxo();
			const session = {
				tenant: "teste",
				ownerId: "test-user",
				sessionHash: "test-session",
			};
			const url = new URL(f.iniciar(p, "ana@example.com", session));
			assert.equal(url.searchParams.get("code_challenge_method"), "S256");
			const params = new URLSearchParams({
				state: url.searchParams.get("state"),
				code: "fake",
			});
			const receipt = f.receber(params);
			assert.throws(() => f.receber(params));
			const { account } = await f.concluir(receipt, session);
			await assert.rejects(f.concluir(receipt, session));
			assert.equal((await renovar(account)).access_token, "teste");
		}
	} finally {
		mock.mockRestore();
		for (const [k, v] of env)
			if (v === undefined) delete process.env[k];
			else process.env[k] = v;
	}
});

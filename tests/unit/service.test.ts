import { test } from "bun:test";
import { fixture } from "../fixture";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import assert from "node:assert/strict";
test("API, MCP, isolamento, cotas, cache e decisão única", async () => {
	process.env.MCP_POR_MINUTO = "10";
	process.env.IMAP_POR_MINUTO = "30";
	process.env.PROPOSTAS_POR_MINUTO = "5";
	process.env.CACHE_SEGUNDOS = "20";

	const s = await fixture();
	const { admin, other, enviados } = s;
	const post = (path, data = {}, key = admin) =>
		fetch(new URL(path, s.url), {
			method: "POST",
			headers: { Authorization: "Bearer " + key },
			body: JSON.stringify(data),
		});
	try {
		assert.equal((await post("estado", {}, "invalid")).status, 401);
		for (const email of ["a@example.com", "b@example.com"])
			assert.equal(
				(
					await post("conta", {
						host: "imap.example.com",
						email,
						senha: "dummy-password",
						smtp: "smtp.example.com",
					})
				).status,
				200,
			);

		await s.monitor();
		assert.equal(
			(await (await post("estado", {}, other)).json()).contas.length,
			0,
		);
		const {
			contas: [a, b],
		} = await (await post("estado")).json();
		assert(!a.senha);
		assert.equal((await post("teste", { id: a.id })).status, 200);
		assert.equal(
			(
				await post(
					"agente",
					{ nome: "intruso", ler: true, contas: [a.id] },
					other,
				)
			).status,
			400,
		);
		assert.equal((await post("teste", { id: a.id }, other)).status, 400);
		for (const ler of [false, true]) {
			const { chave } = await (
				await post("agente", {
					nome: "teste",
					contas: [a.id],
					ler,
					enviar: ler,
					anexos: ler,
				})
			).json();
			assert.equal((await post("estado", {}, chave)).status, 401);
			const client = new Client({ name: "test", version: "1" });
			await client.connect(
				new StreamableHTTPClientTransport(new URL("mcp", s.url), {
					requestInit: { headers: { Authorization: "Bearer " + chave } },
				}),
			);
			assert.equal(
				(await client.listTools()).tools.some((t) => t.name === "read_message"),
				ler,
			);
			const call = (name, args): Promise<any> =>
				client.callTool({ name, arguments: args });
			assert.deepEqual(
				JSON.parse((await call("list_accounts", {})).content[0].text),
				[{ id: a.id, email: a.email, host: a.host }],
			);
			assert.equal(a.monitor.total, 3);
			const names = (await client.listTools()).tools.map((t) => t.name);
			for (const name of [
				"download_attachment",
				"list_attachments",
				"propose_email",
				"propose_reply",
			])
				assert.equal(names.includes(name), ler);
			assert(names.includes("search_messages"));
			if (ler) {
				const args = {
					account: a.id,
					text: "Teste",
					to: "teste@example.com",
					subject: "Teste",
				};
				const proposal = JSON.parse(
					(await call("propose_email", args)).content[0].text,
				);
				assert.equal(enviados.length, 0);
				const decision = { id: proposal.id, aprovar: true };
				assert.equal((await post("decidir", decision, chave)).status, 401);
				assert.equal((await post("decidir", decision, other)).status, 400);
				const results = await Promise.all([
					post("decidir", decision),
					post("decidir", decision),
				]);
				assert.equal(results.filter((r) => r.ok).length, 1);
				assert.equal(enviados.length, 1);
				await call("propose_reply", {
					account: a.id,
					text: "Resposta",
					uid: 1,
					uidValidity: "1",
				});
				const state = await (await post("estado")).json();
				assert.equal(state.fila[0].para, "autor@example.com");
				assert(state.historico.some((h) => h.acao === "SMTP" && h.ok));
				await post("decidir", { id: state.fila[0].id, aprovar: false });
				assert.equal(enviados.length, 1);
			}
			assert.equal((await call("status", { account: b.id })).isError, true);
			assert.equal(
				JSON.parse((await call("status", { account: a.id })).content[0].text)
					.total,
				3,
			);
			const antes = (await (await post("estado")).json()).uso;
			await call("status", { account: a.id });
			const depois = (await (await post("estado")).json()).uso;
			assert.equal(depois.acertos, antes.acertos + 1);
			assert.equal(depois.consultas, antes.consultas);
			for (let i = 0; i < 10 - (ler ? 6 : 4); i++) {
				assert.equal(
					(await call("status", { account: a.id })).isError,
					undefined,
				);
			}
			const limite = await call("status", { account: a.id });
			assert.equal(limite.isError, true);
			assert.match(limite.content[0].text, /Rate limit/);
			assert.equal(limite.structuredContent.code, "RATE_LIMITED");
			assert.equal(limite.structuredContent.scope, "mcp");
			assert.equal(limite.structuredContent.retryable, true);
			assert(limite.structuredContent.retryAfterSeconds > 0);
			const { agentes } = await (await post("estado")).json();
			await post("remover", { id: agentes[0].id });
			assert.equal((await post("mcp", {}, chave)).status, 401);
			await client.close();
		}
		for (let i = 0; i < 15; i++) await post("mcp", {}, "invalido");
		const bloqueio = await post("mcp", {}, "invalido");
		assert.equal(bloqueio.status, 429);
		assert(Number(bloqueio.headers.get("Retry-After")) > 0);
		const details = await bloqueio.json();
		assert.equal(details.scope, "http");
		assert.equal(
			details.retryAfterSeconds,
			Number(bloqueio.headers.get("Retry-After")),
		);
		assert.equal((await post("estado")).status, 200);
		console.log("OK: cofre, autenticação, MCP, isolamento e revogação");
	} finally {
		await s.stop();
	}
}, 60000);

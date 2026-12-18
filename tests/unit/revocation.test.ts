import { test, expect } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "../fixture";
import { randomUUID } from "node:crypto";
import { hash, token } from "../../packages/core/crypto";

test("revogar durante a leitura impede entregar o conteúdo ao agente", async () => {
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const s = await fixture(async () => {
		started.resolve();
		await finish.promise;
		return { trecho: "conteúdo protegido" };
	});
	const client = new Client({ name: "revocation", version: "1" });
	try {
		const { id: tenant } = (await s.repo.tenant(s.admin))!;
		const id = randomUUID(),
			agent = randomUUID(),
			key = token();
		await s.repo.change(tenant, (state) => {
			state.contas.push({
				id,
				email: "a@example.com",
				host: "imap.example.com",
			});
			state.agentes.push({
				id: agent,
				nome: "leitor",
				ler: true,
				contas: [id],
				hash: hash(key),
			});
		});
		await client.connect(
			new StreamableHTTPClientTransport(new URL("mcp", s.url), {
				requestInit: { headers: { Authorization: "Bearer " + key } },
			}),
		);
		const result = client.callTool({
			name: "read_message",
			arguments: { account: id, uidValidity: "1", uid: 1 },
		});
		await started.promise;
		await s.repo.change(tenant, (state) => {
			state.agentes = [];
		});
		finish.resolve();
		const response = await result;
		expect(response.isError).toBe(true);
		expect(JSON.stringify(response)).not.toContain("conteúdo protegido");
	} finally {
		finish.resolve();
		await client.close();
		await s.stop();
	}
}, 30000);

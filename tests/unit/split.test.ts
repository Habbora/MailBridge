import { test, expect } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "../fixture";
import { gateway } from "../../apps/mcp/server";
test("API e MCP em servidores separados validam o acesso independentemente", async () => {
	const s = await fixture(undefined, true);
	const transport = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: gateway(s.url.href),
	});
	const client = new Client({ name: "split", version: "1" });
	const post = (path: string, body = {}, key = s.admin) =>
		fetch(new URL(path, s.url), {
			method: "POST",
			headers: { authorization: "Bearer " + key },
			body: JSON.stringify(body),
		});
	try {
		expect(
			(
				await post("/api/conta", {
					email: "a@example.com",
					senha: "teste",
					host: "imap.example.com",
				})
			).ok,
		).toBe(true);
		const {
			contas: [{ id }],
		} = await (await post("/api/estado")).json();
		const { chave } = await (
			await post("/api/agente", {
				nome: "teste",
				contas: [id],
				ler: false,
				organizar: true,
			})
		).json();
		const endpoint = new URL("/mcp", transport.url);
		expect((await fetch(endpoint, { method: "POST" })).status).toBe(401);
		await client.connect(
			new StreamableHTTPClientTransport(endpoint, {
				requestInit: { headers: { authorization: "Bearer " + chave } },
			}),
		);
		expect((await client.listTools()).tools.map((t) => t.name)).not.toContain(
			"read_message",
		);
		const response = await client.callTool({
			name: "status",
			arguments: { account: id },
		});
		expect(JSON.stringify(response.content)).toContain("uidNext");
		const create = (args: Record<string, unknown>) =>
			client.callTool({ name: "create_folder", arguments: args });
		const folder = "Newsletters e Ofertas";
		const malformed = await create({ account: id, folder, extra: "secret" });
		expect(malformed.structuredContent).toMatchObject({
			stage: "validation",
			code: "INVALID_ARGUMENT",
			retryable: false,
		});
		expect(JSON.stringify(malformed)).not.toContain("secret");
		const denied = await create({ account: id, folder });
		expect(denied.structuredContent).toMatchObject({
			stage: "api",
			code: "FOLDER_NOT_AUTHORIZED",
			retryable: false,
		});
		expect(JSON.stringify(denied)).not.toContain(folder);
		expect(
			(
				await (
					await post(
						"/internal/agent",
						{ name: "ler", args: { conta: id, uid: 1, uidValidity: "1" } },
						chave,
					)
				).json()
			).isError,
		).toBe(true);
		expect((await post("/api/estado", {}, chave)).status).toBe(401);
		let blocked = await fetch(endpoint, { method: "POST" });
		for (let i = 0; i < 15 && blocked.status === 401; i++)
			blocked = await fetch(endpoint, { method: "POST" });
		expect(blocked.status).toBe(429);
		expect(Number(blocked.headers.get("retry-after"))).toBeGreaterThan(0);
		expect(await blocked.json()).toMatchObject({
			scope: "http",
			code: "RATE_LIMITED",
			retryAfterSeconds: Number(blocked.headers.get("retry-after")),
		});
	} finally {
		await client.close();
		await transport.stop(true);
		await s.stop();
	}
}, 30000);

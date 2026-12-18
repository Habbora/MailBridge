import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { gateway } from "../../apps/mcp/server";
import { hash, token } from "../../packages/core/crypto";
import { fixture } from "../fixture";

async function waitForEvent(event: PromiseWithResolvers<void>) {
	const timer = setTimeout(
		() => event.reject(Error("Sem resposta SSE do MCP")),
		3000,
	);
	try {
		await event.promise;
	} finally {
		clearTimeout(timer);
	}
}

for (const split of [false, true]) {
	test(`MCP ${split ? "separado" : "integrado"}: mudança de permissão atualiza as ferramentas uma vez`, async () => {
		const s = await fixture(undefined, split);
		const server = split
			? Bun.serve({
					port: 0,
					hostname: "127.0.0.1",
					fetch: gateway(s.url.href),
				})
			: undefined;
		const endpoint = new URL("/mcp", server?.url ?? s.url);
		const key = token();
		const email = "privado@example.com";
		const authorization = "Bearer " + key;
		const headers = {
			accept: "text/event-stream",
			"mcp-protocol-version": "2025-11-25",
		};
		const first = Promise.withResolvers<void>();
		const afterRefresh = Promise.withResolvers<void>();
		const updates: string[][] = [];
		const frames: string[] = [];
		let lists = 0;
		const client = new Client(
			{ name: "updates", version: "1" },
			{
				listChanged: {
					tools: {
						autoRefresh: true,
						debounceMs: 0,
						onChanged(error, tools) {
							if (error) return afterRefresh.reject(error);
							updates.push((tools ?? []).map((t) => t.name));
						},
					},
				},
			},
		);
		try {
			const { id: tenant } = (await s.repo.tenant(s.admin))!;
			const box = randomUUID();
			await s.repo.change(tenant, (state) => {
				state.contas.push({ id: box, email, host: "imap.example.com" });
				state.agentes.push({
					id: randomUUID(),
					nome: "Leitor",
					hash: hash(key),
					contas: [box],
					ler: false,
				});
			});
			const get = (headers: Record<string, string>) =>
				fetch(endpoint, { headers });
			expect((await get(headers)).status).toBe(401);
			expect((await get({ authorization })).status).toBe(405);
			const legacy = await get({
				...headers,
				authorization,
				"mcp-protocol-version": "2025-06-18",
			});
			expect(legacy.status).toBe(405);
			const initial = await get({ ...headers, authorization });
			expect(initial.status).toBe(200);
			expect(initial.headers.get("content-type")).toContain(
				"text/event-stream",
			);
			const baseline = await initial.text();
			expect(baseline).not.toContain("notifications/tools/list_changed");

			await client.connect(
				new StreamableHTTPClientTransport(endpoint, {
					requestInit: { headers: { authorization } },
					async fetch(url, init) {
						const response = await fetch(url, init);
						if (init?.method !== "GET") {
							if (
								typeof init?.body === "string" &&
								JSON.parse(init.body).method === "tools/list"
							)
								lists++;
							return response;
						}
						const frame = await response.text();
						frames.push(frame);
						first.resolve();
						// Confira mais uma reconexão sem mudança de permissão.
						if (updates.length) afterRefresh.resolve();
						return new Response(frame.replace("retry: 60000", "retry: 15"), {
							status: response.status,
							headers: response.headers,
						});
					},
				}),
			);
			expect(client.getServerCapabilities()?.tools?.listChanged).toBe(true);
			const before = await client.listTools();
			expect(before.tools.map((t) => t.name)).not.toContain("read_message");
			await waitForEvent(first);
			await s.repo.change(tenant, (state) => {
				state.agentes[0].ler = true;
			});
			await waitForEvent(afterRefresh);
			expect(lists).toBe(2);
			expect(updates).toHaveLength(1);
			expect(updates[0]).toContain("read_message");
			expect(
				frames.filter((f) => f.includes("notifications/tools/list_changed")),
			).toHaveLength(1);
			const ids = new Set<string>();
			for (const frame of [baseline, ...frames]) {
				expect(frame).toMatch(/^retry: 60000$/m);
				const id = frame.match(/^id: ?(\S+)$/m)?.[1];
				expect(id).toBeTruthy();
				ids.add(id!);
				for (const privateValue of [email, box, key, hash(key)])
					expect(frame).not.toContain(privateValue);
			}
			expect(ids.size).toBe(frames.length + 1);
		} finally {
			await client.close();
			await server?.stop(true);
			await s.stop();
		}
	}, 20000);
}

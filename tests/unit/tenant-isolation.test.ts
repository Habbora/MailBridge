import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "../fixture";
import { gateway } from "../../apps/mcp/server";
import { token } from "../../packages/core/crypto";

test("API e gateway MCP isolam operadores do mesmo espaço e de outro espaço, inclusive sem a interface", async () => {
	const observed: string[] = [];
	const s = await fixture(async (box, op) => {
		observed.push(box.email);
		if (op === "listar_pastas")
			return { pastas: [{ pasta: "INBOX" }, { pasta: "Reservado" }] };
		if (op === "ler") return { texto: box.email, uid: 1 };
		return { total: 1, uidValidity: "7", uidNext: 2 };
	}, true);
	const mcp = Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		fetch: gateway(s.url.href),
	});
	const client = new Client({ name: "isolation-test", version: "1" });
	const post = (path: string, body: object, session: string, browser = false) =>
		fetch(new URL("api/" + path, s.url), {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(browser
					? { "x-mailbridge": "panel", cookie: session }
					: { authorization: "Bearer " + session }),
			},
			body: JSON.stringify(body),
		});
	const setup = async (admin: string, label: string) => {
		const email = label + "@example.org",
			password = token();
		const result = await post(
			"usuarios/criar",
			{ email, password, role: "operator" },
			admin,
		);
		expect(result.status).toBe(200);
		const auth = await post("login", { email, password }, "");
		expect(auth.status).toBe(200);
		const { session, id: userId } = await auth.json();
		const mail = label + "-mail@example.org";
		const add = await post(
			"conta",
			{
				email: mail,
				host: "imap.example.org",
				smtp: "smtp.example.org",
				senha: token(),
			},
			session,
		);
		expect(add.status).toBe(200);
		const state = async () => (await post("estado", {}, session)).json();
		const {
			contas: [{ id }],
		} = await state();
		const create = await post(
			"agente",
			{
				nome: "agent-" + label,
				contas: [id],
				ler: true,
				anexos: true,
				enviar: true,
				organizar: true,
				pastas: { [id]: ["INBOX"] },
			},
			session,
		);
		expect(create.status).toBe(200);
		const { chave } = await create.json();
		const {
			agentes: [{ id: agent }],
		} = await state();
		return { userId, id, session, agent, mail, chave, state, email, password };
	};
	try {
		const alice = await setup(s.admin, "alice");
		const bob = await setup(s.admin, "bob");
		const clara = await setup(s.other, "clara");
		const login = await post(
			"login",
			{ email: alice.email, password: alice.password },
			"",
			true,
		);
		const cookie = login.headers
			.getSetCookie()
			.find((c) => c.startsWith("mailbridge-panel="))!
			.split(";")[0];
		expect((await post("estado", {}, cookie, true)).status).toBe(200);
		expect((await post("estado", {}, alice.chave)).status).toBe(401);
		expect((await post("usuarios", {}, alice.session)).status).toBe(403);
		expect((await post("platform/admin", {}, cookie, true)).status).toBe(403);
		await client.connect(
			new StreamableHTTPClientTransport(new URL("mcp", mcp.url), {
				requestInit: { headers: { Authorization: "Bearer " + alice.chave } },
			}),
		);
		const call = (name: string, args: Record<string, unknown> = {}) =>
			client.callTool({ name, arguments: args });
		const accounts = await call("list_accounts");
		expect(accounts.isError).not.toBe(true);
		expect(JSON.stringify(accounts.content)).toContain(alice.mail);
		const metrics = async (session: string, body: object = {}) =>
			(await (await post("estado", body, session)).json()).uso;
		const baseline = await metrics(bob.session);
		const workspaceBaseline = await metrics(s.admin);
		const personalBaseline = await metrics(alice.session);
		expect((await call("status", { account: alice.id })).isError).not.toBe(
			true,
		);
		expect((await call("status", { account: alice.id })).isError).not.toBe(
			true,
		);
		const personal = await metrics(alice.session, { screen: "usage" });
		expect(personal.consultas).toBe(personalBaseline.consultas + 1);
		expect(personal.acertos).toBe(personalBaseline.acertos + 1);
		expect(personal.entradas).toBe(personalBaseline.entradas + 1);
		expect(personal.bytes).toBeGreaterThan(personalBaseline.bytes);
		// A caller cannot select another user's counters through the request body.
		for (const screen of [undefined, "usage", "platform"]) {
			const body = { screen, ownerId: alice.userId };
			expect(await metrics(bob.session, body)).toEqual(baseline);
			expect(await metrics(s.admin, body)).toEqual(workspaceBaseline);
		}
		const own = await call("read_message", {
			account: alice.id,
			uidValidity: "7",
			uid: 1,
		});
		expect(own.isError).not.toBe(true);
		expect(JSON.stringify(own.content)).toContain(alice.mail);
		const tools = (await client.listTools()).tools.map((t) => t.name);
		for (const name of [
			"read_message",
			"list_folders",
			"list_messages",
			"status",
			"search_messages",
			"list_attachments",
			"download_attachment",
			"propose_email",
			"move_messages",
		])
			expect(tools).toContain(name);
		observed.length = 0;
		expect(
			(await call("list_messages", { account: alice.id, folder: "Reservado" }))
				.isError,
		).toBe(true);
		for (const [v, key] of [
			[bob, s.admin],
			[clara, s.other],
		] as const) {
			const tenant = (await s.repo.tenant(key))!.id;
			const proposal = crypto.randomUUID();
			await s.repo.change(tenant, (state) => {
				state.fila.push({
					id: proposal,
					agente: v.agent,
					conta: v.id,
					assunto: "Privado",
					texto: "private-" + v.mail,
					para: "test@example.org",
				});
			});
			const before = await s.repo.read(tenant);
			expect(JSON.stringify(accounts.content)).not.toContain(v.mail);
			for (const screen of [
				undefined,
				"accounts",
				"agents",
				"consent",
				"approvals",
				"history",
				"alerts",
				"usage",
				"platform",
				"users",
				"profile",
			]) {
				const result = await post("estado", { screen }, cookie, true);
				expect(result.ok).toBe(true);
				const data = await result.text();
				for (const marker of [v.mail, v.id, v.agent, proposal])
					expect(data).not.toContain(marker);
			}
			const foreign = [
				["teste", { id: v.id }],
				["pastas", { conta: v.id }],
				["avisos", { conta: v.id }],
				[
					"avisos/configurar",
					{ conta: v.id, ativo: true, assuntos: ["assunto"], remetentes: [] },
				],
				[
					"conta/editar",
					{ id: v.id, email: v.mail, host: "imap.example.org", senha: token() },
				],
				["agente", { nome: "outro", contas: [v.id], ler: true }],
				["agente", { nome: "misto", contas: [alice.id, v.id], ler: true }],
				["decidir", { id: proposal, aprovar: false }],
				["decidir", { id: proposal, aprovar: true }],
				["usuarios/editar", { id: v.userId, active: false }],
			] as const;
			for (const [path, body] of foreign) {
				for (const browser of [true, false]) {
					const r = await post(
						path,
						body,
						browser ? cookie : alice.session,
						browser,
					);
					if (path === "avisos") {
						expect(await r.json()).toEqual({ items: [], more: false });
						continue;
					}
					expect([400, 403], path).toContain(r.status);
					expect(await r.text()).not.toContain(v.mail);
				}
			}
			for (const id of [v.id, v.agent]) {
				const r = await post("remover", { id }, alice.session);
				// Unknown IDs in another workspace may be treated as idempotent removal.
				if (v === bob) expect(r.ok).toBe(false);
				expect(await r.text()).not.toContain(v.mail);
			}
			const msg = { account: v.id, uidValidity: "7", uid: 1 };
			for (const [name, args] of [
				["list_folders", { account: v.id }],
				["status", { account: v.id }],
				["search_messages", { account: v.id }],
				["list_messages", { account: v.id }],
				["read_message", msg],
				["list_attachments", msg],
				["download_attachment", { ...msg, part: "1" }],
				[
					"propose_email",
					{
						account: v.id,
						to: "test@example.org",
						subject: "test",
						text: "test",
					},
				],
				[
					"move_messages",
					{
						account: v.id,
						uidValidity: "7",
						uids: [1],
						folder: "INBOX",
						destination: "INBOX",
					},
				],
			] as const) {
				const r = await call(name, args);
				expect(r.isError).toBe(true);
				expect(JSON.stringify(r.content)).not.toContain(v.mail);
			}
			const after = await s.repo.read(tenant);
			expect(after.contas).toEqual(before.contas);
			expect(after.agentes).toEqual(before.agentes);
			expect(after.fila).toEqual(before.fila);
		}
		expect(observed).toEqual([]);
		expect(s.enviados).toEqual([]);
		const disabled = await post(
			"usuarios/editar",
			{ id: alice.userId, active: false },
			s.admin,
		);
		expect(disabled.ok).toBe(true);
		expect((await post("estado", {}, cookie, true)).status).toBe(401);
		expect((await post("estado", {}, alice.session)).status).toBe(401);
		const r = await fetch(new URL("/mcp", mcp.url), {
			headers: { authorization: "Bearer " + alice.chave },
		});
		expect(r.status).toBe(401);
	} finally {
		await client.close();
		await mcp.stop(true);
		await s.stop();
	}
}, 30000);

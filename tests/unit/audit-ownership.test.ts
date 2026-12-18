import { expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { hash, token, vault } from "../../packages/core/crypto";
import { fixture } from "../fixture";

test("o histórico pertence ao dono original mesmo quando outro operador reutiliza o endereço", async () => {
	const s = await fixture();
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const post = async (path: string, data: object, key = "") => {
			const res = await fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { authorization: "Bearer " + key },
				body: JSON.stringify(data),
			});
			expect(res.ok).toBeTrue();
			return res.json();
		};
		async function operator(email: string) {
			const password = token();
			await post(
				"usuarios/criar",
				{ email, password, role: "operator" },
				s.admin,
			);
			return post("login", { email, password });
		}
		const a = await operator("a@example.org");
		const b = await operator("b@example.org");
		const box = {
			email: "comercial@example.org",
			host: "imap.example.org",
			smtp: "smtp.example.org",
			senha: token(),
		};
		await post("conta", box, a.session);
		const {
			contas: [first],
		} = await post("estado", {}, a.session);
		const entry = {
			ownerId: a.id,
			mailboxId: first.id,
			conta: box.email,
			quando: new Date().toISOString(),
			agente: "original",
			acao: "status",
			ok: true,
		};
		await s.repo.log(tenant, entry);
		const history = async (key: string) =>
			(await post("estado", { screen: "history" }, key)).historico;
		const original = await history(a.session);
		expect(original.map((h) => h.agente)).toEqual(["original", "MailBridge"]);
		expect(JSON.stringify(original)).not.toContain(a.id);
		expect(await history(s.admin)).toEqual([]);
		expect(await history(b.session)).toEqual([]);
		// A record containing only the old address does not establish ownership.
		await expect(
			s.repo.log(tenant, { ...entry, ownerId: b.id }),
		).rejects.toThrow();
		await expect(
			s.repo.log(tenant, { ...entry, mailboxId: undefined } as any),
		).rejects.toThrow();
		await expect(
			s.repo.log((await s.repo.tenant(s.other))!.id, entry),
		).rejects.toThrow();
		await s.pg.query("insert into audit(tenant,payload) values($1,$2)", [
			tenant,
			vault(s.key).seal({ ...entry, agente: "ambíguo" }, tenant),
		]);
		await s.repo.schema();
		expect(await history(a.session)).toEqual(original);
		expect(await history(s.admin)).toEqual([]);
		await post("remover", { id: first.id }, a.session);
		await post("conta", { ...box, senha: token() }, b.session);
		const {
			contas: [second],
		} = await post("estado", {}, b.session);
		expect(second.id).not.toBe(first.id);
		expect(await history(a.session)).toEqual(original);
		expect((await history(b.session)).map((h) => h.agente)).toEqual([
			"MailBridge",
		]);
		expect(await history(s.admin)).toEqual([]);
		await expect(s.repo.log(tenant, entry)).rejects.toThrow();
		const stored = await s.pg.query(
			"select owner_id,payload from audit where owner_id is not null",
		);
		expect(stored.rows.length).toBe(3);
		expect(JSON.stringify(stored.rows)).not.toContain(box.email);
	} finally {
		await s.stop();
	}
}, 30000);

test("um vínculo antigo inconsistente não expõe caixas, propostas, pastas nem envia e-mail", async () => {
	const observed: string[] = [];
	let duringRead: (() => Promise<void>) | undefined;
	const s = await fixture(async (box) => {
		observed.push(box.email);
		await duringRead?.();
		return { texto: "conteúdo reservado" };
	});
	const client = new Client({ name: "ownership", version: "1" });
	try {
		const tenant = (await s.repo.tenant(s.admin))!.id;
		const email = "operador@example.org",
			password = token();
		await s.repo.users.create(
			tenant,
			email,
			await Bun.password.hash(password),
			"operator",
		);
		const ownerId = (await s.repo.users.byEmail(email)).id;
		const agentId = crypto.randomUUID(),
			own = crypto.randomUUID(),
			foreign = crypto.randomUUID();
		const key = token(),
			proposal = crypto.randomUUID();
		const rights = {
			ler: true,
			anexos: true,
			organizar: true,
			apagar: true,
			restaurar: true,
			lixeiraVirtual: false,
			rascunhos: true,
			enviar: true,
			autoEnviar: true,
		};
		const account = { host: "imap.example.org", smtp: "smtp.example.org" };
		await s.repo.change(tenant, (state) => {
			state.contas.push(
				{ ...account, id: own, email: "own@example.org" },
				{ ...account, id: foreign, ownerId, email: "foreign@example.org" },
			);
			state.agentes.push({
				id: agentId,
				nome: "antigo",
				hash: hash(key),
				contas: [own, foreign],
				ler: true,
				pastas: { [own]: ["INBOX"], [foreign]: ["INBOX", "Confidencial"] },
				permissoes: { [own]: rights, [foreign]: rights },
			});
			state.fila.push({
				id: proposal,
				agente: agentId,
				conta: foreign,
				assunto: "Assunto",
				para: "alguem@example.org",
				texto: "proposta inválida",
			});
		});
		const post = (path: string, data: object, session = s.admin) =>
			fetch(new URL("/api/" + path, s.url), {
				method: "POST",
				headers: { authorization: "Bearer " + session },
				body: JSON.stringify(data),
			});
		const { session } = await (
			await post("login", { email, password }, "")
		).json();
		for (const actor of [session, s.admin]) {
			expect((await (await post("estado", {}, actor)).json()).fila).toEqual([]);
			for (const aprovar of [true, false]) {
				expect(
					(await post("decidir", { id: proposal, aprovar }, actor)).ok,
				).toBeFalse();
			}
		}
		const visible = await (await post("estado", { screen: "agents" })).text();
		expect(visible).not.toContain("Confidencial");
		expect(visible).not.toContain(foreign);
		expect(
			(await s.repo.authorizedMailboxes(tenant, agentId)).map((m) => m.id),
		).toEqual([own]);
		expect(await s.repo.authorizedMailboxes(tenant, agentId, foreign)).toEqual(
			[],
		);
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
				requestInit: { headers: { authorization: "Bearer " + key } },
			}),
		);
		const call = (name: string, args: object = {}) =>
			client.callTool({ name, arguments: { ...args } });
		const listed = await call("list_accounts");
		expect(JSON.stringify(listed.content)).toContain(own);
		expect(JSON.stringify(listed.content)).not.toContain(foreign);
		for (const name of [
			"status",
			"list_folders",
			"propose_email",
			"send_email",
			"move_messages",
		]) {
			const args = name.endsWith("_email")
				? { to: "test@example.org", subject: "Teste", text: "Um teste" }
				: name === "move_messages"
					? {
							folder: "INBOX",
							destination: "Confidencial",
							uidValidity: "10",
							uids: [1],
						}
					: {};
			expect(
				(await call(name, { account: foreign, ...args })).isError,
			).toBeTrue();
		}
		expect(observed).toEqual([]);
		expect(s.enviados).toEqual([]);
		expect((await s.repo.read(tenant)).fila).toHaveLength(1);
		// Re-check a response in flight after ownership changes, just like revocation.
		duringRead = () =>
			s.repo.change(tenant, (state) => {
				state.contas.find((m) => m.id === own)!.ownerId = ownerId;
			});
		const res = await call("read_message", {
			account: own,
			uid: 1,
			uidValidity: "10",
		});
		expect(res.isError).toBeTrue();
		expect(JSON.stringify(res)).not.toContain("conteúdo reservado");
		expect(observed).toEqual(["own@example.org"]);
		expect((await call("list_accounts")).content).toEqual([
			{ type: "text", text: "[]" },
		]);
	} finally {
		await client.close();
		await s.stop();
	}
}, 30000);

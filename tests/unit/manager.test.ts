import { expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { fixture } from "../fixture";
import Redis from "ioredis-mock";
import { randomUUID } from "node:crypto";
import { manager } from "../../apps/api/manager";
import { savedTemplates, saveTemplate } from "../../apps/api/account-settings";
import type { TenantContext } from "../../apps/api/context";
import { mailboxes } from "../../apps/api/mailboxes";
import { controle } from "../../packages/core/control";
import { token } from "../../packages/core/crypto";
import { fluxo } from "../../packages/core/providers";
import type {
	Agent,
	BoxPermissions,
	ConnectionAttempt,
	State,
} from "../../packages/core/models";

const profile = {
	nome: "Pessoal",
	host: "imap.example.com",
	smtp: "smtp.example.com",
	porta: 465,
};
const permissions: BoxPermissions = {
	ler: true,
	anexos: false,
	organizar: false,
	apagar: false,
	restaurar: false,
	lixeiraVirtual: true,
	rascunhos: false,
	enviar: false,
	autoEnviar: false,
};
const input = {
	email: "ana@example.com",
	senha: "senha-secreta",
	confirmar: true,
};

test("modelos do mesmo espaço não se misturam e o legado fica com o administrador", () => {
	const tenant = randomUUID(),
		a = randomUUID(),
		b = randomUUID();
	const state: State = {
		contas: [],
		agentes: [],
		fila: [],
		historico: [],
		modelos: [{ ...profile, id: "old" }],
	};
	const first = saveTemplate(state, profile, false, a, tenant)!;
	const second = saveTemplate(state, profile, false, b, tenant)!;
	expect(savedTemplates(state, tenant, tenant).map((v) => v.id)).toEqual([
		"old",
	]);
	expect(savedTemplates(state, a, tenant)).toEqual([first]);
	expect(savedTemplates(state, b, tenant)).toEqual([second]);
	expect(() =>
		saveTemplate(state, { id: first.id }, true, b, tenant),
	).toThrow();
	expect(() =>
		saveTemplate(
			state,
			{ ...second, host: "outro.example.com" },
			false,
			a,
			tenant,
		),
	).toThrow();
	saveTemplate(state, { id: first.id }, true, a, tenant);
	expect(savedTemplates(state, b, tenant)).toEqual([second]);
});

test("gerenciador MCP sem caixas permite só o dono do link no painel", async () => {
	const s = await fixture();
	const client = new Client({ name: "cadastro", version: "1" });
	const panel = (
		name: string,
		body: unknown,
		headers: Record<string, string> = {},
	) =>
		fetch(new URL("/api/" + name, s.url), {
			method: "POST",
			headers: {
				"X-MailBridge": "panel",
				"Content-Type": "application/json",
				...headers,
			},
			body: JSON.stringify(body),
		});
	const cookie = async (key: string) => {
		const response = await panel(
			"token",
			{},
			{ Authorization: "Bearer " + key },
		);
		expect(response.ok).toBe(true);
		return { Cookie: response.headers.get("set-cookie")!.split(";")[0] };
	};
	try {
		const owner = await cookie(s.admin),
			other = await cookie(s.other);
		const { chave } = await (
			await panel(
				"agente",
				{ nome: "Gerenciador", contas: [], gerenciar: true },
				owner,
			)
		).json();
		expect(chave).toBeTruthy();
		await client.connect(
			new StreamableHTTPClientTransport(new URL("/mcp", s.url), {
				requestInit: { headers: { Authorization: "Bearer " + chave } },
			}),
		);
		const call = async (name: string, args: Record<string, unknown> = {}) => {
			const response = await client.callTool({ name, arguments: args });
			expect(response.isError).toBeUndefined();
			return JSON.parse((response.content as { text: string }[])[0].text);
		};
		const names = (await client.listTools()).tools.map((t) => t.name);
		for (const name of [
			"list_providers",
			"create_provider",
			"start_account_setup",
			"get_account_setup",
		])
			expect(names).toContain(name);
		expect(names).not.toContain("read_message");
		const created = await call("create_provider", {
			name: profile.nome,
			host: profile.host,
			smtp: profile.smtp,
			port: profile.porta,
		});
		expect(await call("list_providers")).toEqual([created]);
		const { id, url } = await call("start_account_setup", {
			provider: created.id,
		});
		const body = { codigo: new URL(url).hash.slice(1) };
		expect((await panel("gerenciador/previa", body, other)).ok).toBe(false);
		expect(
			(
				await panel("gerenciador/previa", body, {
					Authorization: "Bearer " + chave,
				})
			).ok,
		).toBe(false);
		const preview = await (
			await panel("gerenciador/previa", body, owner)
		).json();
		expect(preview.provedor).toEqual({ ...profile, id: created.id });
		expect((await panel("gerenciador/cancelar", body, owner)).ok).toBe(true);
		expect((await call("get_account_setup", { id })).status).toBe("cancelled");
	} finally {
		await client.close();
		await s.stop();
	}
}, 20000);

function setup() {
	const tenant = randomUUID(),
		ownerId = randomUUID();
	const agent: Agent = {
		id: randomUUID(),
		ownerId,
		nome: "Assistente",
		hash: token(),
		gerenciar: true,
		ler: false,
		contas: [],
	};
	const state: State = {
		agentes: [structuredClone(agent)],
		contas: [],
		fila: [],
		historico: [],
	};
	const redis = new Redis();
	const user = { active: true, tenant };
	const attempts: {
		tenant: string;
		ownerId: string;
		entry: ConnectionAttempt;
	}[] = [];
	const repo = {
		recordConnection: async (
			tenant: string,
			ownerId: string,
			entry: ConnectionAttempt,
		) => {
			attempts.push({ tenant, ownerId, entry });
		},
		users: { byId: async (id: string) => (id === ownerId ? user : undefined) },
		activeAgent: async (_tenant: string, id: string) =>
			state.agentes.find((a) => a.id === id),
		read: async () => structuredClone(state),
		change: async (_tenant: string, fn: (s: State) => unknown) => {
			const next = structuredClone(state);
			const result = fn(next);
			Object.assign(state, next);
			return result;
		},
	} as unknown as TenantContext["repo"];
	const ctx = { tenant, repo, uso: controle(redis, token(), tenant) };
	const oauth = fluxo();
	const operations: string[] = [];
	const servers: string[] = [];
	const network = { revoke: false };
	const { add } = mailboxes(
		ctx,
		async (c, op) => {
			operations.push(op);
			if (network.revoke) state.agentes = [];
			if (!c.senha && !c.access_token) throw Error();
			return { uidNext: 1, uidValidity: "3", total: 0 };
		},
		async () => "enviado",
	);
	const service = manager(ctx, redis, oauth, add, async (name) => {
		servers.push(name);
	});
	const exec = (name: string, args: unknown = {}) =>
		service.execute(agent, name, args) as Promise<any>;
	async function start(provedor: string) {
		const issued = await exec("iniciar_cadastro_conta", { provedor });
		const url = new URL(issued.url);
		expect(url.pathname).toBe("/app/conectar");
		expect(url.search).toBe("");
		const codigo = url.hash.slice(1);
		expect(codigo).toHaveLength(64);
		return { id: issued.id, codigo };
	}
	const session = { tenant, ownerId, sessionHash: token() };
	const post = (acao: string, body: unknown, actor = ownerId) =>
		service.route("/gerenciador/" + acao, body, actor, "pt-BR", session);
	return {
		session,
		exec,
		start,
		state,
		agent,
		ownerId,
		tenant,
		post,
		redis,
		service,
		attempts,
		operations,
		servers,
		network,
		user,
		oauth,
	};
}

test("link de uso único só conecta após aprovação do dono, sem expor a senha ou ampliar o acesso", async () => {
	const s = setup();
	try {
		const created = await s.exec("criar_provedor", profile);
		expect(created.ownerId).toBeUndefined();
		expect(await s.exec("listar_provedores")).toEqual([created]);
		await expect(
			s.exec("criar_provedor", { ...profile, senha: "não permitido" }),
		).rejects.toThrow();
		await expect(
			s.exec("criar_provedor", {
				...profile,
				nome: "Local",
				host: "127.0.0.1",
			}),
		).rejects.toThrow();
		const { codigo, id } = await s.start(created.id);
		expect((await s.post("previa", { codigo }, randomUUID())).ok).toBe(false);
		expect(
			(await s.post("conectar", { ...input, codigo }, randomUUID())).ok,
		).toBe(false);
		const preview = await (await s.post("previa", { codigo })).json();
		expect(preview.provedor).toEqual(created);
		await expect(
			s.post("conectar", { ...input, codigo, host: "outro.example.com" }),
		).rejects.toThrow();
		expect(s.operations).toEqual([]);
		const form = { ...input, codigo, usuario: "operador" };
		const replies = await Promise.all([
			s.post("conectar", form),
			s.post("conectar", form),
		]);
		expect(replies.filter((r) => r.ok)).toHaveLength(1);
		expect(s.state.contas[0].usuario).toBe(form.usuario);
		expect(s.attempts).toHaveLength(1);
		expect(s.attempts[0]).toMatchObject({
			ownerId: s.ownerId,
			tenant: s.tenant,
			entry: { acao: "cadastro", ok: true, usuarioPersonalizado: true },
		});
		expect(JSON.stringify(s.attempts)).not.toMatch(/operador|senha-secreta/);
		expect(s.operations).toEqual(["status"]);
		expect(s.servers).toEqual([profile.host, profile.smtp]);
		expect(s.state.contas).toHaveLength(1);
		expect(s.state.contas[0].ownerId).toBe(s.ownerId);
		expect(s.state.agentes[0].contas).toEqual([]);
		expect(await s.exec("consultar_cadastro", { id })).toEqual({
			id,
			estado: "conectado",
		});
		expect((await s.post("previa", { codigo })).ok).toBe(false);
		for (const r of replies) expect(await r.text()).not.toContain(input.senha);
		for (const key of await s.redis.keys(
			"mailbridge:manager:" + s.tenant + ":*",
		))
			expect(await s.redis.get(key)).not.toContain(input.senha);
		const another = await s.start(created.id);
		expect(
			(
				await s.post("conectar", {
					...input,
					email: "segunda@example.com",
					codigo: another.codigo,
					permissoes: permissions,
					pastas: ["INBOX", "Arquivo"],
				})
			).ok,
		).toBe(true);
		const second = s.state.contas[1].id;
		expect(s.state.agentes[0].contas).toEqual([second]);
		expect(s.state.agentes[0].permissoes).toEqual({ [second]: permissions });
		expect(s.state.agentes[0].pastas).toEqual({
			[second]: ["INBOX", "Arquivo"],
		});
	} finally {
		s.redis.disconnect();
	}
});

test("link revogado, expirado, cancelado ou com servidor alterado não salva a caixa", async () => {
	const s = setup();
	try {
		const created = await s.exec("criar_provedor", {
			nome: profile.nome,
			host: profile.host,
		});
		const first = await s.start(created.id);
		expect(
			(
				await s.post("conectar", {
					...input,
					codigo: first.codigo,
					permissoes: { ...permissions, enviar: true },
				})
			).ok,
		).toBe(false);
		expect((await s.post("cancelar", { codigo: first.codigo })).ok).toBe(true);
		expect(
			(await s.post("conectar", { ...input, codigo: first.codigo })).ok,
		).toBe(false);
		const expired = await s.start(created.id);
		const now = Date.now();
		const clock = spyOn(Date, "now").mockImplementation(() => now + 901_000);
		try {
			expect(
				(await s.post("conectar", { ...input, codigo: expired.codigo })).ok,
			).toBe(false);
		} finally {
			clock.mockRestore();
		}
		const modified = await s.start(created.id);
		saveTemplate(
			s.state,
			{ ...created, host: "novo.example.com" },
			false,
			s.ownerId,
			s.tenant,
		);
		expect(
			(await s.post("conectar", { ...input, codigo: modified.codigo })).ok,
		).toBe(false);
		expect(s.operations).toEqual([]);
		const late = await s.start(created.id);
		s.network.revoke = true;
		expect(
			(
				await s.post("conectar", {
					...input,
					codigo: late.codigo,
					permissoes: permissions,
				})
			).ok,
		).toBe(false);
		expect(s.operations).toEqual(["status"]);
		expect(s.state.contas).toHaveLength(0);
		await expect(s.exec("listar_provedores")).rejects.toThrow();
	} finally {
		s.redis.disconnect();
	}
});

test("OAuth usa somente servidores predefinidos e mantém o vínculo com o gerenciador após o retorno", async () => {
	const s = setup();
	const id = process.env.GOOGLE_CLIENT_ID,
		secret = process.env.GOOGLE_CLIENT_SECRET;
	process.env.GOOGLE_CLIENT_ID = "teste";
	process.env.GOOGLE_CLIENT_SECRET = "teste";
	const mock = spyOn(globalThis, "fetch").mockImplementation((async (url) =>
		String(url).startsWith("https://gmail.googleapis.com/")
			? Response.json({ emailAddress: input.email })
			: Response.json({
					access_token: "access",
					refresh_token: "refresh",
				})) as typeof fetch);
	try {
		const spoiled = await s.exec("criar_provedor", {
			nome: "Outro",
			host: "imap.gmail.com",
			smtp: "smtp.example.com",
		});
		const unsafe = await s.start(spoiled.id);
		expect(
			(
				await s.post("oauth", {
					codigo: unsafe.codigo,
					email: input.email,
					confirmar: true,
				})
			).ok,
		).toBe(false);
		const created = await s.exec("criar_provedor", {
			nome: "Google",
			host: "imap.gmail.com",
		});
		const { codigo } = await s.start(created.id);
		const attempt = { codigo, email: input.email, confirmar: true };
		expect(
			(await s.service.route("/gerenciador/oauth", attempt, s.ownerId)).ok,
		).toBe(false);
		expect(
			(
				await s.service.route(
					"/gerenciador/oauth",
					attempt,
					s.ownerId,
					"pt-BR",
					{ ...s.session, ownerId: randomUUID() },
				)
			).ok,
		).toBe(false);
		const { url } = await (
			await s.post("oauth", {
				codigo,
				email: input.email,
				confirmar: true,
				permissoes: permissions,
			})
		).json();
		const redirect = new URL(url);
		expect(redirect.hostname).toBe("accounts.google.com");
		const params = new URLSearchParams({
			state: redirect.searchParams.get("state")!,
			code: "code",
		});
		const response = await s.oauth.concluir(s.oauth.receber(params), s.session);
		expect(response.ownerId).toBe(s.ownerId);
		await s.service.callback(
			response.manager!,
			response.account,
			response.access_token,
			s.ownerId,
			async () => {},
		);
		await expect(
			s.service.callback(
				response.manager!,
				response.account,
				response.access_token,
				s.ownerId,
				async () => {},
			),
		).rejects.toThrow();
		expect(s.state.contas[0].smtp).toBeUndefined();
		expect(s.attempts[0].entry).toMatchObject({
			acao: "cadastro",
			ok: true,
			usuarioPersonalizado: false,
		});
		expect(s.state.agentes[0].contas).toEqual([s.state.contas[0].id]);
	} finally {
		mock.mockRestore();
		if (id === undefined) delete process.env.GOOGLE_CLIENT_ID;
		else process.env.GOOGLE_CLIENT_ID = id;
		if (secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
		else process.env.GOOGLE_CLIENT_SECRET = secret;
		s.redis.disconnect();
	}
});

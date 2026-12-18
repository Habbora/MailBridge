import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type Redis from "ioredis";
import { z } from "zod";
import { hash, token } from "../../packages/core/crypto";
import { mailEndpoint } from "../../packages/core/mail-endpoint";
import type {
	Agent,
	Mailbox,
	ProviderTemplate,
	State,
} from "../../packages/core/models";
import { publicOrigin } from "../../packages/core/origin";
import {
	type fluxo,
	type MailOAuthSession,
	providerForTemplate,
} from "../../packages/core/providers";
import { agente, boxPermissions, conta } from "../../packages/core/schemas";
import { folderName } from "../../packages/core/tools";
import {
	savedTemplates,
	saveTemplate,
	templateSchema,
} from "./account-settings";
import { permissionsFor } from "./agent-access";
import type { TenantContext } from "./context";
import { json } from "./http";
import type { mailboxes } from "./mailboxes";

const ttl = 15 * 60;
const code = z.string().regex(/^[a-f0-9]{64}$/);
const connection = z.object({
	codigo: code,
	confirmar: z.literal(true),
	email: conta.shape.email.max(254),
	permissoes: boxPermissions.optional(),
	pastas: z.array(folderName).min(1).max(100).default(["INBOX"]),
	especiais: z
		.object({
			lixeira: folderName.optional(),
			rascunhos: folderName.optional(),
		})
		.strict()
		.optional(),
});
const passwordLink = connection
	.extend({ senha: conta.shape.senha, usuario: conta.shape.usuario })
	.strict();
const oauthLink = connection.strict();
type Grant = Pick<
	z.infer<typeof connection>,
	"permissoes" | "pastas" | "especiais"
>;
type Ticket = {
	id: string;
	ownerId: string;
	agentId: string;
	templateId: string;
	fingerprint: string;
	expires: number;
};
const profile = ({ id, nome, host, smtp, porta }: ProviderTemplate) => ({
	id,
	nome,
	host,
	smtp,
	porta,
});
const publicHosts = (template: Pick<ProviderTemplate, "host" | "smtp">) => {
	for (const name of [template.host, template.smtp]) {
		if (!name) continue;
		if (
			isIP(name) ||
			!name.includes(".") ||
			!/^[a-z0-9.-]+$/i.test(name) ||
			/(?:^|\.)localhost$/i.test(name)
		)
			throw Error();
	}
};

function authorize(
	current: Agent | undefined,
	ownerId: string,
): asserts current is Agent {
	if (!current?.gerenciar || current.ownerId !== ownerId) throw Error();
}

function attach(agent: Agent, mailbox: Mailbox, grant: Grant) {
	const { permissoes, pastas, especiais } = grant;
	if (!permissoes) return;
	if (!mailbox.smtp && permissoes.enviar) throw Error();
	const previous =
		agent.permissoes ??
		Object.fromEntries(
			agent.contas.map((id) => {
				const { ler, anexos, organizar, enviar, rascunhos } = permissionsFor(
					agent,
					id,
				);
				return [
					id,
					{
						ler,
						anexos,
						organizar,
						enviar,
						rascunhos,
						apagar: organizar,
						restaurar: organizar,
						lixeiraVirtual: false,
						autoEnviar: false,
					},
				];
			}),
		);
	agent.permissoes = { ...previous, [mailbox.id]: permissoes };
	agent.contas.push(mailbox.id);
	agent.pastas = { ...agent.pastas, [mailbox.id]: [...new Set(pastas)] };
	if (especiais)
		agent.especiais = { ...agent.especiais, [mailbox.id]: especiais };
	agente.parse(agent);
}

export function manager(
	{ tenant, repo, uso }: TenantContext,
	redis: Redis,
	oauth: ReturnType<typeof fluxo>,
	add: ReturnType<typeof mailboxes>["add"],
	checkServer: (name: string) => Promise<unknown> = (name) =>
		mailEndpoint(name, undefined, ""),
) {
	const prefix = "mailbridge:manager:" + tenant + ":";
	const ticketKey = (secret: string) => prefix + "ticket:" + hash(secret);
	const oauthKey = (secret: string) => prefix + "oauth:" + hash(secret);
	const statusKey = (agentId: string, id: string) =>
		prefix + "status:" + agentId + ":" + id;
	const setStatus = (ticket: Ticket, value: string, seconds = ttl) =>
		redis.set(statusKey(ticket.agentId, ticket.id), value, "EX", seconds);
	function select(
		state: State,
		ownerId: string,
		agentId: string,
		templateId: string,
	) {
		const agent = state.agentes.find((a) => a.id === agentId);
		authorize(agent, ownerId);
		const template = savedTemplates(state, ownerId, tenant).find(
			(t) => t.id === templateId,
		);
		if (!template) throw Error();
		publicHosts(template);
		const details = profile(template);
		return {
			agent,
			details,
			fingerprint: hash(JSON.stringify([agent.nome, details])),
		};
	}
	function revalidate(ticket: Ticket, state: State) {
		const result = select(
			state,
			ticket.ownerId,
			ticket.agentId,
			ticket.templateId,
		);
		if (
			result.fingerprint !== ticket.fingerprint ||
			ticket.expires <= Date.now()
		)
			throw Error();
		return result;
	}
	async function activeUser(ownerId: string) {
		if (ownerId === tenant) return;
		const user = await repo.users.byId(ownerId);
		if (!user?.active || user.tenant !== tenant) throw Error();
	}

	async function execute(caller: Agent, name: string, args: unknown) {
		const { ownerId, id: agentId } = caller;
		if (!ownerId) throw Error();
		authorize(caller, ownerId);
		await activeUser(ownerId);
		if (name === "criar_provedor") {
			const fields = templateSchema.strict().parse(args);
			publicHosts(fields);
			return repo.change(tenant, (state) => {
				authorize(
					state.agentes.find((a) => a.id === agentId),
					ownerId,
				);
				return profile(saveTemplate(state, fields, false, ownerId, tenant)!);
			});
		}
		if (name === "consultar_cadastro") {
			authorize(await repo.activeAgent(tenant, agentId), ownerId);
			const { id } = z.object({ id: z.uuid() }).strict().parse(args);
			return {
				id,
				estado:
					(await redis.get(statusKey(agentId, id))) ??
					"expirado ou indisponível",
			};
		}
		const state = await repo.read(tenant);
		authorize(
			state.agentes.find((a) => a.id === agentId),
			ownerId,
		);
		if (name === "listar_provedores")
			return savedTemplates(state, ownerId, tenant).map(profile);
		if (name !== "iniciar_cadastro_conta") throw Error();
		const { provedor: templateId } = z
			.object({ provedor: z.string().min(1).max(128) })
			.strict()
			.parse(args);
		const { fingerprint } = select(state, ownerId, agentId, templateId);
		const id = randomUUID();
		const secret = token();
		const expires = Date.now() + ttl * 1000;
		const ticket: Ticket = {
			id,
			agentId,
			ownerId,
			templateId,
			fingerprint,
			expires,
		};
		await redis.set(ticketKey(secret), JSON.stringify(ticket), "EX", ttl);
		await setStatus(ticket, "pendente");
		return {
			id,
			url:
				(publicOrigin ?? "http://localhost:8787") + "/app/conectar#" + secret,
			expiraEm: new Date(expires).toISOString(),
		};
	}

	// Checking the owner, template and grant inside the same transaction that
	// inserts the mailbox prevents an approval from surviving agent revocation.
	async function complete(
		ticket: Ticket,
		grant: Grant,
		mailbox: Omit<Mailbox, "id">,
		accessToken?: string,
		recheckSession?: () => Promise<void>,
	) {
		const result = await add(
			{ ...mailbox, ownerId: ticket.ownerId },
			accessToken,
			(state, account) =>
				attach(revalidate(ticket, state).agent, account, grant),
			recheckSession,
		);
		await setStatus(ticket, "conectado").catch(() => {});
		return { mensagemAviso: result.mensagemAviso };
	}
	async function callback(
		secret: string,
		account: Omit<Mailbox, "id">,
		accessToken: string,
		ownerId: string,
		recheckSession: () => Promise<void>,
	) {
		const raw = await redis.getdel(oauthKey(code.parse(secret)));
		if (!raw) throw Error();
		const { ticket, grant }: { ticket: Ticket; grant: Grant } = JSON.parse(raw);
		try {
			if (ticket.ownerId !== ownerId) throw Error();
			await activeUser(ticket.ownerId);
			const { details } = revalidate(ticket, await repo.read(tenant));
			if (
				!account.provider ||
				account.provider !== providerForTemplate(details)
			)
				throw Error();
			return await complete(
				ticket,
				grant,
				{
					...account,
					smtp: details.smtp ? account.smtp : undefined,
					porta: details.porta,
				},
				accessToken,
				recheckSession,
			);
		} catch {
			await setStatus(ticket, "não conectado").catch(() => {});
			throw Error();
		}
	}
	async function route(
		path: string,
		body: unknown,
		ownerId: string,
		language: import("../../packages/core/models").Language = "pt-BR",
		session?: MailOAuthSession,
	) {
		await uso.consumir("link-agente", ownerId, 60, ownerId);
		const invalid = () =>
			json(
				{
					erro: "Link expirado, já usado ou indisponível para este usuário. Solicite outro ao agente.",
				},
				400,
			);
		const { codigo } = z.object({ codigo: code }).parse(body);
		const key = ticketKey(codigo);
		const raw = await redis.get(key);
		if (!raw) return invalid();
		const ticket: Ticket = JSON.parse(raw);
		if (ticket.ownerId !== ownerId) return invalid();
		const state = await repo.read(tenant);
		let selected: ReturnType<typeof revalidate>;
		try {
			selected = revalidate(ticket, state);
		} catch {
			return invalid();
		}
		const { agent, details } = selected;
		const provider = providerForTemplate(details);
		if (path === "/gerenciador/previa")
			return json({
				agente: agent.nome,
				provedor: details,
				oauth: provider,
				expiraEm: new Date(ticket.expires).toISOString(),
			});
		if (path === "/gerenciador/cancelar") {
			if ((await redis.getdel(key)) !== raw) return invalid();
			await setStatus(ticket, "cancelado");
			return json({ estado: "cancelado" });
		}
		const viaOAuth = path === "/gerenciador/oauth";
		if (!viaOAuth && path !== "/gerenciador/conectar") return json({}, 404);
		const form = (viaOAuth ? oauthLink : passwordLink).parse(body);
		const { email, permissoes, pastas, especiais } = form;
		if (
			(viaOAuth &&
				(!provider ||
					!session ||
					session.ownerId !== ownerId ||
					session.tenant !== tenant)) ||
			(!details.smtp && permissoes?.enviar)
		)
			return json(
				{ erro: "Configuração indisponível para este provedor." },
				400,
			);
		if (permissoes) {
			// Validate the complete grant before sending any credentials.
			attach(
				structuredClone(agent),
				{ id: randomUUID(), email, host: details.host, smtp: details.smtp },
				form,
			);
		}
		await uso.consumir("cadastro-agente", ownerId, 5, ownerId);
		// Only one POST wins, even if separate browser tabs submit together.
		if ((await redis.getdel(key)) !== raw) return invalid();
		const grant = { permissoes, pastas, especiais };
		try {
			if (
				state.contas.some(
					(box) => box.email.toLowerCase() === email.toLowerCase(),
				)
			)
				throw Error();
			await checkServer(details.host);
			if (details.smtp) await checkServer(details.smtp);
			const seconds = Math.ceil((ticket.expires - Date.now()) / 1000);
			if (seconds <= 0) throw Error();
			if (viaOAuth && provider && session) {
				const resume = token();
				const url = oauth.iniciar(provider, email, session, resume, language);
				await redis.set(
					oauthKey(resume),
					JSON.stringify({ ticket, grant }),
					"EX",
					seconds,
				);
				await setStatus(ticket, "aguardando OAuth", seconds);
				return json({ url });
			}
			const mailbox = conta.parse({
				...details,
				email,
				usuario: (form as z.infer<typeof passwordLink>).usuario,
				senha: (form as z.infer<typeof passwordLink>).senha,
			});
			return json({
				estado: "conectado",
				...(await complete(ticket, grant, { ...mailbox, language })),
			});
		} catch {
			await setStatus(ticket, "não conectado").catch(() => {});
			return json(
				{
					erro: "Não foi possível conectar a caixa. Confira se ela já existe no painel e solicite outro link para tentar novamente.",
				},
				400,
			);
		}
	}
	return { execute, route, callback };
}

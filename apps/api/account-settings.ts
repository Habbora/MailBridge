import { z } from "zod";
import type {
	State,
	ProviderTemplate,
	Mailbox,
} from "../../packages/core/models";
import { conta } from "../../packages/core/schemas";
import type { TenantContext } from "./context";
import type { mailboxes } from "./mailboxes";
import { json } from "./http";
// Older spaces copied these entries into storage on the first template edit.
const legacySeeds: ProviderTemplate[] = [
	{
		id: "umbler",
		nome: "Umbler",
		host: "imap.umbler.com",
		smtp: "",
		porta: 587,
	},
	{ id: "uol", nome: "UOL", host: "imap.uol.com.br", smtp: "", porta: 587 },
	{ id: "gmail", nome: "Gmail", host: "imap.gmail.com", smtp: "", porta: 587 },
];
// Unattributed legacy presets remain available to the original workspace
// administrator. A new member never inherits the administrator's servers.
export function savedTemplates(
	state: Pick<State, "modelos">,
	ownerId?: string,
	tenant?: string,
) {
	return (state.modelos ?? []).filter(
		(item) =>
			(item.ownerId ?? tenant) === ownerId &&
			!legacySeeds.some(
				(seed) =>
					seed.id === item.id &&
					seed.nome === item.nome &&
					seed.host === item.host &&
					seed.smtp === item.smtp &&
					seed.porta === item.porta,
			),
	);
}
export const templateSchema = conta
	.pick({ host: true, smtp: true, porta: true })
	.extend({
		nome: z
			.string()
			.trim()
			.min(1)
			.max(80)
			.regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]+$/u),
		smtp: conta.shape.smtp.default(""),
	});
export function saveTemplate(
	state: State,
	body: unknown,
	remove: boolean,
	ownerId?: string,
	tenant?: string,
) {
	const { id } = z.object({ id: z.string().min(1).optional() }).parse(body);
	const others = (state.modelos ?? []).filter(
		(item) => (item.ownerId ?? tenant) !== ownerId,
	);
	const list = savedTemplates(state, ownerId, tenant);
	const index = list.findIndex((t) => t.id === id);
	if (id && index < 0) throw Error();
	let saved: ProviderTemplate | undefined;
	if (remove) {
		if (!id) throw Error();
		list.splice(index, 1);
	} else {
		const data = templateSchema.parse(body);
		if (
			list.some(
				(t) => t.id !== id && t.nome.toLowerCase() === data.nome.toLowerCase(),
			)
		)
			throw Error();
		saved = {
			id:
				id && !legacySeeds.some((seed) => seed.id === id)
					? id
					: crypto.randomUUID(),
			...(ownerId ? { ownerId } : {}),
			...data,
		};
		if (id) list[index] = saved;
		else {
			if (list.length >= 100) throw Error();
			list.push(saved);
		}
	}
	state.modelos = [...others, ...list];
	return saved;
}
function settings(c: Mailbox) {
	return JSON.stringify([
		c.ownerId,
		c.email,
		c.usuario,
		c.host,
		c.smtp,
		c.porta,
		c.senha,
		c.provider,
	]);
}
export async function editAccount(
	{ repo, tenant, uso }: TenantContext,
	query: ReturnType<typeof mailboxes>["query"],
	body: unknown,
	ownerId: string,
) {
	const { id, senha, ...fields } = conta
		.extend({ id: z.uuid(), senha: z.string().max(2048).optional() })
		.parse(body);
	const previous = await repo.read(tenant);
	const old = previous.contas.find(
		(c) => c.id === id && (c.ownerId ?? tenant) === ownerId,
	);
	if (!old || old.provider)
		return json({ erro: "Conta indisponível ou gerenciada por OAuth." }, 400);
	// Older clients omit the field. An explicit empty string restores address login.
	fields.usuario = (fields.usuario ?? old.usuario) || undefined;
	const loginChanged =
		(fields.usuario || fields.email) !== (old.usuario || old.email);
	const changed =
		loginChanged ||
		fields.host !== old.host ||
		fields.email !== old.email ||
		(!!fields.smtp &&
			(fields.smtp !== old.smtp || fields.porta !== (old.porta ?? 587)));
	const isLinked = (state: State) =>
		changed && state.agentes.some((a) => a.contas.includes(id));
	const blocked = () =>
		json(
			{
				erro: "Revogue o acesso dos agentes a esta caixa antes de alterar o endereço, o usuário ou os servidores. Depois da troca, autorize a nova conexão.",
			},
			409,
		);
	if (isLinked(previous)) return blocked();
	if (changed && !senha)
		return json(
			{
				erro: "Informe a senha para alterar o e-mail, o usuário ou os servidores.",
			},
			400,
		);
	const candidate = {
		id,
		ownerId,
		...conta.parse({ ...fields, senha: senha || old.senha }),
	};
	const status = await query(candidate, "status", [], false, "editar");
	const saved = await repo.change(tenant, (state) => {
		const current = state.contas.find((c) => c.id === id);
		if (!current || settings(current) !== settings(old)) throw Error();
		// OAuth consent or another panel may have linked an agent during IMAP verification.
		if (isLinked(state)) return "linked";
		if (
			state.contas.some(
				(c) =>
					c.id !== id &&
					c.email.toLowerCase() === candidate.email.toLowerCase(),
			)
		)
			throw Error();
		if (
			(changed || (old.smtp && !candidate.smtp)) &&
			state.fila.some((d) => d.conta === id)
		)
			return false;
		if (
			loginChanged ||
			current.email !== candidate.email ||
			current.host !== candidate.host
		)
			delete current.avisos;
		if (changed || !candidate.smtp) {
			delete current.trackOpens;
			delete current.openGeneration;
		}
		Object.assign(current, candidate, {
			usuario: candidate.usuario,
			smtp: candidate.smtp,
			monitor: { ...status, ok: true, quando: new Date().toISOString() },
		});
		return true;
	});
	if (saved === "linked") return blocked();
	if (!saved)
		return json(
			{
				erro: "Resolva as propostas pendentes desta conta antes de mudar os servidores, o usuário ou o e-mail.",
			},
			409,
		);
	uso.invalidar(id);
	return json(status);
}

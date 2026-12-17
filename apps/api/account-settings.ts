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
export function savedTemplates(state: Pick<State, "modelos">) {
	return (state.modelos ?? []).filter(
		(item) =>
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
const model = conta.pick({ host: true, smtp: true, porta: true }).extend({
	nome: z.string().trim().min(1).max(80),
	smtp: conta.shape.smtp.default(""),
});
export function saveTemplate(state: State, body: unknown, remove: boolean) {
	const { id } = z.object({ id: z.string().min(1).optional() }).parse(body);
	const list = savedTemplates(state);
	const index = list.findIndex((t) => t.id === id);
	if (id && index < 0) throw Error();
	if (remove) {
		if (!id) throw Error();
		list.splice(index, 1);
	} else {
		const data = model.parse(body);
		if (
			list.some(
				(t) => t.id !== id && t.nome.toLowerCase() === data.nome.toLowerCase(),
			)
		)
			throw Error();
		if (id)
			list[index] = {
				id: legacySeeds.some((seed) => seed.id === id)
					? crypto.randomUUID()
					: id,
				...data,
			};
		else {
			if (list.length >= 100) throw Error();
			list.push({ id: crypto.randomUUID(), ...data });
		}
	}
	state.modelos = list;
}
function settings(c: Mailbox) {
	return JSON.stringify([
		c.email,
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
) {
	const { id, senha, ...fields } = conta
		.extend({ id: z.uuid(), senha: z.string().max(2048).optional() })
		.parse(body);
	const old = (await repo.read(tenant)).contas.find((c) => c.id === id);
	if (!old || old.provider)
		return json({ erro: "Conta indisponível ou gerenciada por OAuth." }, 400);
	const changed =
		fields.host !== old.host ||
		fields.email !== old.email ||
		(!!fields.smtp && fields.smtp !== old.smtp);
	if (changed && !senha)
		return json(
			{ erro: "Informe a senha para alterar o e-mail ou os servidores." },
			400,
		);
	const candidate = {
		id,
		...conta.parse({ ...fields, senha: senha || old.senha }),
	};
	const status = await query(candidate, "status", []);
	const saved = await repo.change(tenant, (state) => {
		const current = state.contas.find((c) => c.id === id);
		if (!current || settings(current) !== settings(old)) throw Error();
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
		if (current.email !== candidate.email || current.host !== candidate.host)
			delete current.avisos;
		Object.assign(current, candidate, {
			smtp: candidate.smtp,
			monitor: { ...status, ok: true, quando: new Date().toISOString() },
		});
		return true;
	});
	if (!saved)
		return json(
			{
				erro: "Resolva as propostas pendentes desta conta antes de mudar os servidores ou o e-mail.",
			},
			409,
		);
	uso.invalidar(id);
	return json(status);
}

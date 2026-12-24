import type { Agent, FolderRoles } from "../../packages/core/models";
import {
	catalog,
	isChange,
	managerNames,
	type Permissions,
} from "../../packages/core/tools";
import { reservedPath, trashAlias, trashPath } from "../../packages/core/trash";
import { hash } from "../../packages/core/crypto";
import { McpProblem } from "../../packages/core/mcp-errors";
export function permissionsFor(agent: Agent, conta?: string): Permissions {
	const legacy = {
		ler: !!agent.ler,
		anexos: !!agent.anexos,
		enviar: !!agent.enviar,
		organizar: !!agent.organizar,
		rascunhos: !!agent.rascunhos,
		...(agent.gerenciar && { gerenciar: true }),
	};
	if (!agent.permissoes) return legacy;
	const list = (conta ? [conta] : agent.contas).map((id) => {
		const p = agent.permissoes![id];
		if (!p || !agent.contas.includes(id)) throw Error();
		return p;
	});
	return {
		ler: list.some((p) => p.ler),
		anexos: list.some((p) => p.anexos),
		enviar: list.some((p) => p.enviar),
		organizar: list.some((p) => p.organizar),
		rascunhos: list.some((p) => p.rascunhos),
		apagar: list.some((p) => p.apagar),
		restaurar: list.some((p) => p.restaurar),
		editar: list.some((p) => p.rascunhos && p.apagar),
		autoEnviar: list.some((p) => p.enviar && p.autoEnviar),
		autoMover: list.some((p) => p.organizar && p.autoMover === true),
		proporCriacaoPasta: list.some(
			(p) => p.organizar && p.criarPastas === "aprovacao",
		),
		autoCriarPasta: list.some(
			(p) => p.organizar && p.criarPastas === "automatica",
		),
		criacaoDesativada:
			list.some((p) => p.organizar) &&
			list.every((p) => !p.organizar || p.criarPastas === "desativada"),
		autoApagar: list.some((p) => p.apagar && p.autoApagar === true),
		gerenciar: !!agent.gerenciar,
	};
}
// Aggregated capabilities describe the catalog, never a grant to execute a change.
export function automaticChange(agent: Agent, name: string, conta: string) {
	if (conta && name === "criar_pasta")
		return permissionsFor(agent, conta).autoCriarPasta === true;
	if (!conta || (name !== "mover_mensagens" && name !== "mover_para_lixeira"))
		return false;
	const p = permissionsFor(agent, conta);
	return name === "mover_mensagens"
		? p.autoMover === true
		: p.autoApagar === true;
}
export function virtualKey(agent: Agent, conta: string) {
	const p = agent.permissoes?.[conta];
	return p?.lixeiraVirtual
		? "MBVault-" + hash(agent.id + ":" + conta).slice(0, 32)
		: undefined;
}
export function foldersFor(agent: Agent, conta: string) {
	if (!agent.contas.includes(conta)) throw Error();
	const paths = (agent.pastas?.[conta] ?? ["INBOX"]).filter(
		(p) => !reservedPath(p),
	);
	const p = agent.permissoes?.[conta];
	if (!p?.lixeiraVirtual) return paths;
	const visible = paths.filter(
		(path) => !trashPath(path, agent.especiais?.[conta]?.lixeira),
	);
	if (p.apagar || p.restaurar) visible.push(trashAlias);
	return visible;
}
// A pending proposal can name an unlisted path. It never makes it visible
// to reads, moves or attachments, which always use foldersFor().
export function needsFolderGrant(agent: Agent, conta: string, pasta: string) {
	return !(agent.pastas?.[conta] ?? ["INBOX"]).includes(pasta);
}
export function checkAccess(
	agent: Agent | undefined,
	name: string,
	args: { conta?: string; pasta?: string; destino?: string; texto?: string },
	expected?: FolderRoles,
): asserts agent is Agent {
	if (!agent || !catalog(permissionsFor(agent)).has(name)) throw Error();
	if (name === "contas" || managerNames.has(name)) return;
	if (!args.conta) throw Error();
	const permissions = permissionsFor(agent, args.conta);
	if (!catalog(permissions).has(name)) {
		if (name === "criar_pasta")
			throw new McpProblem("FOLDER_CREATION_DISABLED");
		throw Error();
	}
	if (name === "criar_pasta") {
		const path = args.pasta;
		if (
			!path ||
			reservedPath(path) ||
			trashPath(path, agent.especiais?.[args.conta]?.lixeira)
		)
			throw new McpProblem("FOLDER_NOT_AUTHORIZED");
		if (/[\u202a-\u202e\u2066-\u2069]/u.test(path))
			throw new McpProblem("INVALID_FOLDER_PATH");
	}
	if (
		name === "mover_mensagens" &&
		[args.pasta, args.destino].some(
			(path) =>
				path && trashPath(path, agent.especiais?.[args.conta!]?.lixeira),
		)
	)
		throw Error();
	if (virtualKey(agent, args.conta)) {
		if (name === "restaurar" && args.pasta !== trashAlias) throw Error();
		if (
			(name === "mover_para_lixeira" || name === "editar_rascunho") &&
			args.destino !== trashAlias
		)
			throw Error();
		if (isChange(name) && args.pasta === trashAlias && name !== "restaurar")
			throw Error();
		if (
			args.destino === trashAlias &&
			name !== "mover_para_lixeira" &&
			name !== "editar_rascunho"
		)
			throw Error();
	}
	const folders = foldersFor(agent, args.conta);
	if (isChange(name) || name === "listar_pastas") {
		const assigned = agent.especiais?.[args.conta];
		if (
			assigned?.lixeira !== expected?.lixeira ||
			assigned?.rascunhos !== expected?.rascunhos ||
			Object.values(assigned ?? {}).some(
				(path) => !(agent.pastas?.[args.conta!] ?? ["INBOX"]).includes(path),
			)
		)
			throw Error();
	}
	if (
		name === "listar_pastas" ||
		name === "importar_pdf" ||
		name === "preparar_pdf" ||
		name === "listar_envios" ||
		name === "estado_proposta" ||
		name === "propor_envio" ||
		name === "enviar_email"
	)
		return;
	if (
		name === "criar_pasta" &&
		permissions.proporCriacaoPasta &&
		args.pasta &&
		needsFolderGrant(agent, args.conta, args.pasta)
	) {
		if ((agent.pastas?.[args.conta]?.length ?? 1) >= 100)
			throw new McpProblem("FOLDER_LIMIT_REACHED");
		return;
	}
	if (!folders.includes(args.pasta ?? "INBOX"))
		throw new McpProblem("FOLDER_NOT_AUTHORIZED");
	if (args.destino !== undefined && !folders.includes(args.destino))
		throw new McpProblem("FOLDER_NOT_AUTHORIZED");
	if (name === "buscar" && args.texto !== undefined && !permissions.ler)
		throw Error();
}

import { chatPdf, type pdfUploads } from "./chat-pdf";
import { resolveFiles, stage, snapshot, scopeFor } from "./attachments";
import { randomUUID } from "node:crypto";
import {
	catalog,
	directNames,
	managerNames,
	moveStates,
	isChange,
	recipient,
	type Change,
} from "../../packages/core/tools";
import { z } from "zod";
import { Limite } from "../../packages/core/control";
import { englishTool } from "../../packages/core/mcp-english";
import { englishError } from "../../packages/core/mcp-result";
import {
	limitFailure,
	mcpFailure,
	McpProblem,
} from "../../packages/core/mcp-errors";
import {
	assignedMailbox,
	sameMailbox,
	type Agent,
	type Mailbox,
	type ImapProposal,
	type SentCopy,
} from "../../packages/core/models";
import { SearchError } from "../../packages/core/search";
import {
	OrganizationError,
	type OrganizationPreview,
} from "../../packages/core/organization";
import {
	automaticChange,
	checkAccess,
	foldersFor,
	needsFolderGrant,
	permissionsFor,
	virtualKey,
} from "./agent-access";
import { applyImapChange } from "./decisions";
import { listSentEmails } from "./sent-emails";

import { resumo } from "../../packages/core/public";
import type { mailboxes } from "./mailboxes";
import type { TenantContext, Sender } from "./context";
import { SmtpRejected, submit } from "./submission";

// Both automatic and queued changes must match the complete preview.
function verifyPreview(
	dados: ImapProposal["dados"],
	previa: OrganizationPreview,
	virtual?: string,
) {
	const ids = dados.uids ?? (dados.uid ? [dados.uid] : []);
	const messages = previa?.mensagens ?? [];
	if (
		!previa ||
		previa.conta !== dados.conta ||
		previa.pasta !== dados.pasta ||
		previa.destino !== dados.destino ||
		(dados.destino &&
			!previa.destinoUidValidity &&
			!(virtual && dados.destino === "Lixeira")) ||
		previa.para !== dados.para ||
		previa.assunto !== dados.assunto ||
		(dados.texto && !previa.uidValidity) ||
		(dados.uidValidity && previa.uidValidity !== dados.uidValidity) ||
		ids.length !== messages.length ||
		messages.some(
			(m, index) =>
				m.uid !== ids[index] ||
				m.conta !== dados.conta ||
				m.pasta !== dados.pasta ||
				m.uidValidity !== dados.uidValidity ||
				!Array.isArray(m.de),
		)
	)
		throw new OrganizationError(
			"A prévia não corresponde à operação solicitada. Refaça a consulta.",
		);
}

export function toolsFor(
	agent: Agent,
	{ repo, tenant, uso }: TenantContext,
	query: ReturnType<typeof mailboxes>["query"],
	extras?: {
		credencial: ReturnType<typeof mailboxes>["credencial"];
		send: Sender;
		uploads?: ReturnType<typeof pdfUploads>;
		manager: ReturnType<typeof import("./manager").manager>;
	},
) {
	const permissions = permissionsFor(agent);
	const tools = catalog(permissions);
	const ownerId = agent.ownerId ?? tenant;
	function registrar(acao: string, mailbox: Mailbox | undefined, ok: boolean) {
		const event = {
			ownerId,
			origem: "agente" as const,
			agentId: agent.id,
			quando: new Date().toISOString(),
			agente: agent.nome,
			acao,
			ok,
		};
		return repo.log(
			tenant,
			mailbox
				? { ...event, mailboxId: mailbox.id, conta: mailbox.email }
				: event,
		);
	}

	async function preparar(
		name: string,
		args,
		[c]: Mailbox[],
		onAttempt: () => void,
	) {
		if (!c?.smtp) throw Error();
		const virtual = virtualKey(agent, c.id);
		const dados = args.uid
			? await query(c, "resposta", [
					args.uidValidity,
					String(args.uid),
					undefined,
					args.pasta ?? "INBOX",
					c.id,
					...(virtual ? [{ virtual, especiais: agent.especiais?.[c.id] }] : []),
				])
			: args;
		const header = z
			.object({
				...recipient,
				referencia: z
					.string()
					.max(500)
					.regex(/^[^\r\n]+$/)
					.optional(),
			})
			.parse(dados);
		const draft = {
			...(await snapshot(
				repo.attachments,
				scopeFor(tenant, ownerId, c.id),
				args.attachmentIds,
				agent,
			)),
			id: randomUUID(),
			ownerId,
			agente: agent.id,
			conta: c.id,
			texto: await repo.platform.decorate(args.texto),
			...(args.uid ? { pasta: args.pasta ?? "INBOX" } : {}),
			...header,
		};
		if (directNames.has(name)) {
			if (!extras) throw Error();
			await uso.consumir("smtp", c.id, 10, ownerId);
			const credentials = await extras.credencial(c);
			const attachments = await resolveFiles(
				repo.attachments,
				scopeFor(tenant, ownerId, c.id),
				draft.filesInfo,
				agent,
			);
			const state = await repo.read(tenant);
			const live = await repo.activeAgent(tenant, agent.id);
			checkAccess(live, name, args);
			if (
				virtualKey(live, c.id) !== virtual ||
				!sameMailbox(tenant, ownerId, live, c, state.contas)
			)
				throw Error();
			// Recheck source folder access after loading the bytes.
			if (draft.filesInfo)
				await snapshot(
					repo.attachments,
					scopeFor(tenant, ownerId, c.id),
					args.attachmentIds,
					live,
				);
			const ready = { ...draft, attachments };
			let sentCopy: SentCopy;
			try {
				sentCopy = await submit(
					{ tenant, repo, uso },
					live,
					c,
					ready,
					credentials,
					extras.send,
					name,
					onAttempt,
				);
			} catch (error) {
				if (error instanceof SmtpRejected) throw error;
				throw new OrganizationError(
					"Envio SMTP não confirmado. Confira a caixa antes de repetir. Não reenvie automaticamente.",
				);
			}
			return {
				id: draft.id,
				estado: "Envio aceito pelo servidor SMTP",
				sentCopy,
			};
		}
		await repo.change(tenant, (state) => {
			const live = state.agentes.find((a) => a.id === agent.id);
			checkAccess(live, args.uid ? "propor_resposta" : "propor_envio", args);
			if (
				!sameMailbox(tenant, ownerId, live, c, state.contas) ||
				virtualKey(live, c.id) !== virtual ||
				state.fila.length >= 100
			)
				throw Error();
			state.fila.push(draft);
		});
		return { id: draft.id, estado: "Aguardando aprovação no painel" };
	}
	async function changeMessages(
		operacao: Change,
		dados: ImapProposal["dados"],
		c: Mailbox,
		automatic: boolean,
	) {
		if (dados.uids && new Set(dados.uids).size !== dados.uids.length)
			throw new OrganizationError("O lote contém UIDs repetidos.");
		if (dados.pasta === dados.destino)
			throw new OrganizationError("Escolha uma pasta de destino diferente.");
		const especiais = agent.especiais?.[c.id];
		const virtual = virtualKey(agent, c.id);
		const expand =
			operacao === "criar_pasta" && needsFolderGrant(agent, c.id, dados.pasta);
		// Never probe an ungranted path on behalf of the agent. The owner
		// authorizes the exact name before IMAP validation in decisions.ts.
		if (expand && automatic) throw Error();
		const previa = expand
			? { conta: c.id, pasta: dados.pasta }
			: await query(c, operacao, [
					{ ...dados, especiais, virtual, de: c.email, confirmar: false },
				]);
		verifyPreview(dados, previa, virtual);
		const proposal: ImapProposal = {
			...(expand && { autorizarPasta: true }),
			...(await snapshot(
				repo.attachments,
				scopeFor(tenant, ownerId, c.id),
				dados.attachmentIds,
				agent,
			)),
			id: randomUUID(),
			ownerId,
			agente: agent.id,
			conta: c.id,
			operacao,
			virtual,
			especiais,
			dados,
			previa,
		};
		if (automatic) {
			const result = await applyImapChange(
				{ repo, tenant, uso },
				query,
				proposal,
				c,
				ownerId,
				"automatic",
			);
			if (operacao === "criar_pasta")
				return {
					id: proposal.id,
					estado: result.estado,
					operacao,
					conta: c.id,
					pasta: dados.pasta,
				};
			const { accepted, partial: uncertain } = moveStates;
			if (
				!result ||
				(result.estado !== accepted && result.estado !== uncertain)
			)
				throw new OrganizationError(
					"O servidor não confirmou a operação IMAP. Verifique as pastas antes de repetir.",
				);
			const parcial = !!result.parcial || result.estado === uncertain;
			// Only return logical paths and the identifiers needed to find moved mail.
			return {
				id: proposal.id,
				estado: parcial ? uncertain : accepted,
				operacao,
				conta: c.id,
				pasta: dados.pasta,
				destino: dados.destino,
				uidValidity: dados.uidValidity,
				uids: dados.uids,
				destinoUidValidity: result.destinoUidValidity,
				novosUids: result.novosUids?.map(({ uid, novoUid }) => ({
					uid,
					novoUid,
				})),
				parcial,
			};
		}
		const proposalId = await repo.change(tenant, (state) => {
			const live = state.agentes.find((a) => a.id === agent.id);
			checkAccess(live, operacao, dados, especiais);
			if (
				virtualKey(live, c.id) !== virtual ||
				!sameMailbox(tenant, ownerId, live, c, state.contas)
			)
				throw Error();
			if (operacao === "criar_pasta") {
				if (
					expand !== needsFolderGrant(live, c.id, dados.pasta) ||
					automaticChange(live, operacao, c.id)
				)
					throw Error();
				const existing = state.fila.find(
					(item) =>
						"operacao" in item &&
						item.operacao === operacao &&
						item.agente === live.id &&
						item.conta === c.id &&
						(item.ownerId ?? tenant) === ownerId &&
						item.dados.pasta === dados.pasta &&
						!!item.autorizarPasta === expand,
				);
				if (existing) return existing.id;
			}
			if (state.fila.length >= 100) throw Error();
			state.fila.push(proposal);
			return proposal.id;
		});
		// The existence of a backing trash folder is private. Keep the full
		// destination validity only in the stored preview for approval.
		const publicPreview: OrganizationPreview = { ...previa };
		if (operacao === "mover_para_lixeira" || operacao === "editar_rascunho")
			delete publicPreview.destinoUidValidity;
		return {
			id: proposalId,
			estado: "Aguardando aprovação no painel",
			operacao,
			previa: publicPreview,
		};
	}
	async function run(
		name: string,
		args: any,
		allowed: Mailbox[],
		automatic: boolean,
	) {
		if (managerNames.has(name)) {
			if (!extras) throw Error();
			return extras.manager.execute(agent, name, args);
		}
		if (name === "contas")
			return allowed.map((c) => ({
				...resumo(c),
				...(agent.permissoes && {
					permissoes: Object.entries(permissionsFor(agent, c.id))
						.filter(([key, enabled]) => enabled && key !== "gerenciar")
						.map(([key]) => key),
				}),
			}));
		const [c] = allowed;
		if (!c) throw Error();
		const virtual = virtualKey(agent, c.id);
		const scope = virtual
			? { virtual, especiais: agent.especiais?.[c.id] }
			: undefined;
		if (isChange(name)) return changeMessages(name, args, c, automatic);
		if (name === "importar_pdf") {
			const { filename, content } = await chatPdf(args.file);
			return stage(
				repo.attachments,
				scopeFor(tenant, ownerId, c.id),
				filename,
				"application/pdf",
				content,
				undefined,
				agent.id,
			);
		}
		if (name === "preparar_pdf") {
			if (!extras?.uploads) throw Error();
			return extras.uploads.prepare({
				tenant,
				ownerId,
				agentId: agent.id,
				account: c.id,
				filename: args.filename,
				sha256: args.sha256,
			});
		}
		if (name === "listar_envios")
			return repo.agentSends(tenant, ownerId, agent.id, c.id);
		if (name === "estado_proposta") {
			const pending = (await repo.read(tenant)).fila.find(
				(d) => d.id === args.id,
			);
			if (pending) {
				if (
					"operacao" in pending ||
					pending.agente !== agent.id ||
					pending.conta !== c.id ||
					(pending.ownerId ?? tenant) !== ownerId
				)
					throw Error();
				return {
					id: args.id,
					status: pending.filesInfo?.some((f) => f.expires <= Date.now())
						? "expired"
						: "pending",
				};
			}
			const receipt = await repo.proposalReceipt(tenant, args.id);
			if (
				!receipt ||
				receipt.agent !== agent.id ||
				receipt.ownerId !== ownerId ||
				receipt.account !== c.id
			)
				throw Error();
			return {
				id: args.id,
				status: receipt.status,
				replacementId: receipt.replacementId,
				sentCopy: receipt.sentCopy,
			};
		}
		if (name === "listar_pastas") {
			const pastas = foldersFor(agent, c.id);
			const result = await query(c, name, [
				{ conta: c.id, pastas, virtual, especiais: agent.especiais?.[c.id] },
			]);
			return {
				conta: c.id,
				pastas: result.pastas.filter((f) => pastas.includes(f.pasta)),
			};
		}
		if (name === "buscar")
			return query(
				c,
				name,
				[{ ...args, ...scope, pasta: args.pasta ?? "INBOX" }],
				!args.cursor && !args.uidValidity,
			);
		const params = [
			args.uidValidity,
			args.uid ? String(args.uid) : undefined,
			args.parte,
			args.pasta ?? "INBOX",
			c.id,
			...(scope ? [scope] : []),
		];
		if (name === "baixar" && args.temporary) {
			const file = await query(c, name, [...params.slice(0, 5), scope, true]);
			return stage(
				repo.attachments,
				scopeFor(tenant, ownerId, c.id),
				file.nome,
				file.tipo,
				file.content,
				{ agent: agent.id, pasta: args.pasta ?? "INBOX", virtual },
			);
		}
		return query(c, name, params, true);
	}
	async function execute(name: string, input: unknown) {
		const spec = tools.get(name);
		let mailbox: Mailbox | undefined;
		let attempted = false;
		let finish: ((success: boolean) => Promise<unknown>) | undefined;
		try {
			await uso.consumir("agente", agent.id, undefined, ownerId);
			if (!spec) throw Error();
			if (!spec.readOnly)
				await uso.consumir("proposta", agent.id, undefined, ownerId, name);
			const args: any = z.object(spec.shape).strict().parse(input);
			const especiais = agent.especiais?.[args.conta];
			const fresh = await repo.activeAgent(tenant, agent.id);
			checkAccess(fresh, name, args, especiais);
			if ((fresh.ownerId ?? tenant) !== ownerId) throw Error();
			if (
				name === "criar_pasta" &&
				needsFolderGrant(fresh, args.conta, args.pasta) !==
					needsFolderGrant(agent, args.conta, args.pasta)
			)
				throw new McpProblem("FOLDER_NOT_AUTHORIZED");
			const autoAllowed = automaticChange(agent, name, args.conta);
			const automatic = autoAllowed && !args.attachmentIds;
			if (autoAllowed !== automaticChange(fresh, name, args.conta))
				throw Error();
			if (
				args.conta &&
				virtualKey(fresh, args.conta) !== virtualKey(agent, args.conta)
			)
				throw Error();
			const allowed = managerNames.has(name)
				? []
				: await repo.authorizedMailboxes(tenant, agent.id, args.conta);
			if (allowed.some((box) => !assignedMailbox(tenant, ownerId, fresh, box)))
				throw Error();
			if (args.conta) {
				if (allowed.length !== 1 || allowed[0].id !== args.conta) throw Error();
				mailbox = allowed[0];
				const category = automatic
					? "alteracoes"
					: directNames.has(name)
						? "envios"
						: spec.readOnly &&
								name !== "listar_pastas" &&
								name !== "listar_envios" &&
								name !== "estado_proposta"
							? "consultas"
							: undefined;
				finish = await repo.platform.reserve(
					tenant,
					agent.ownerId === tenant ? undefined : agent.ownerId,
					args.conta,
					isChange(name) && !automatic ? "proposta_" + name : name,
					category,
				);
			}
			const data =
				name === "propor_envio" ||
				name === "propor_resposta" ||
				directNames.has(name)
					? await preparar(name, args, allowed, () => {
							attempted = true;
						})
					: await run(name, args, allowed, automatic);
			if (directNames.has(name) || automatic) {
				// A late audit failure cannot undo an accepted SMTP send or IMAP move.
				const ok = !data.parcial;
				await finish?.(ok).catch(() =>
					console.error("Erro ao contabilizar operação", data.id),
				);
				if (!attempted)
					await registrar(name, mailbox, ok).catch(() =>
						console.error("Erro ao registrar operação", data.id),
					);
				return {
					content: [{ type: "text" as const, text: JSON.stringify(data) }],
				};
			}
			const current = await repo.activeAgent(tenant, agent.id);
			checkAccess(current, name, args, especiais);
			if ((current.ownerId ?? tenant) !== ownerId) throw Error();
			const visible = allowed.length
				? await repo.authorizedMailboxes(tenant, agent.id, args.conta)
				: [];
			if (
				allowed.some(
					(c) =>
						!sameMailbox(tenant, ownerId, current, c, visible) ||
						virtualKey(current, c.id) !== virtualKey(agent, c.id),
				) ||
				(name === "listar_pastas" &&
					data.pastas.some(
						(f) => !foldersFor(current, args.conta).includes(f.pasta),
					))
			)
				throw Error();
			const result =
				name === "listar_envios"
					? listSentEmails(data, allowed[0], [agent, fresh, current], args)
					: data;
			await finish?.(true);
			finish = undefined;
			await registrar(name, mailbox, true);
			return {
				content: [{ type: "text" as const, text: JSON.stringify(result) }],
			};
		} catch (e) {
			await finish?.(false).catch(() => {});
			if (!attempted && !(e instanceof Limite))
				await registrar(name, mailbox, false).catch(() => {});
			const tool = spec ? englishTool(name).name : undefined;
			if (e instanceof Limite && !attempted) return limitFailure(e, tool);
			if (e instanceof McpProblem) return mcpFailure(e.code, "api", tool);
			if (e instanceof SmtpRejected)
				return mcpFailure("SMTP_REJECTED", "api", tool);
			if (attempted)
				return mcpFailure(
					"OPERATION_UNCONFIRMED",
					"api",
					tool,
					"SMTP delivery was not confirmed. Check the mailbox before trying again. Do not resend automatically.",
				);
			if (e instanceof SearchError)
				return mcpFailure(
					"SEARCH_FAILED",
					"api",
					tool,
					englishError(e.message),
				);
			if (e instanceof OrganizationError)
				return e.code
					? mcpFailure(e.code, "imap", tool)
					: mcpFailure(
							"ORGANIZATION_FAILED",
							"imap",
							tool,
							englishError(e.message),
						);
			if (!spec) return mcpFailure("TOOL_UNAVAILABLE", "api");
			return mcpFailure(
				spec.readOnly
					? "ACCESS_OR_SERVICE_UNAVAILABLE"
					: "OPERATION_UNCONFIRMED",
				"api",
				tool,
			);
		}
	}
	return { permissions, execute };
}

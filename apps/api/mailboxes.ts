import { randomUUID } from "node:crypto";
import { Limite } from "../../packages/core/control";
import { renovar } from "../../packages/core/providers";
import type { TenantContext, MailBackend, AccountInput } from "./context";
import type { Mailbox, ConnectionAttempt } from "../../packages/core/models";
import { ConnectionFailure, reportConnection } from "./connection-report";
import { type connectionNotices, noticeMessages } from "./connection-notice";
export function mailboxes(
	{ repo, tenant, uso }: TenantContext,
	backend: MailBackend,
	notify: ReturnType<typeof connectionNotices>,
) {
	const tokens = new Map<string, Promise<string>>();
	const change = <T>(fn: (s: import("../../packages/db").State) => T) =>
		repo.change(tenant, fn);
	async function credencial(c: AccountInput) {
		if (!c.provider || !c.id) return c;
		if (!tokens.has(c.id))
			tokens.set(
				c.id,
				renovar(c)
					.then(async (r) => {
						if (r.refresh_token)
							await change((s) => {
								const item = s.contas.find((i) => i.id === c.id);
								if (item && item.refresh_token === c.refresh_token)
									item.refresh_token = r.refresh_token;
							});
						return r.access_token;
					})
					.finally(() => tokens.delete(c.id!)),
			);
		return { ...c, access_token: await tokens.get(c.id) };
	}
	async function query(
		c: AccountInput,
		op: string,
		args: unknown[],
		cache = false,
		acao?: ConnectionAttempt["acao"],
	) {
		return uso.consultar(
			c.id,
			op,
			args,
			async () => {
				const check = async () => {
					const account = await credencial(c).catch((error) => {
						if (acao && c.provider) throw new ConnectionFailure("oauth");
						throw error;
					});
					return backend(account, op, args);
				};
				const dados = acao
					? await reportConnection({ repo, tenant }, c, acao, check)
					: await check();
				if (c.id && !cache && (op === "status" || op === "monitor"))
					uso.invalidar(c.id);
				return dados;
			},
			cache,
			c.ownerId ?? tenant,
		);
	}
	async function add(
		c: Omit<Mailbox, "id">,
		access_token?: string,
		bind?: (s: import("../../packages/db").State, c: Mailbox) => void,
		recheckSession?: () => Promise<void>,
	) {
		const status = await query(
			{ ...c, access_token },
			"status",
			[],
			false,
			bind ? "cadastro" : c.provider ? "oauth" : "adicionar",
		);
		// OAuth can be revoked while the IMAP server is responding.
		await recheckSession?.();
		const added = await change((s) => {
			const existing = s.contas.find(
				(x) => x.email.toLowerCase() === c.email.toLowerCase(),
			);
			if (
				existing &&
				(bind ||
					(existing.ownerId ?? tenant) !== (c.ownerId ?? tenant) ||
					!c.provider ||
					existing.provider !== c.provider ||
					!access_token)
			)
				throw Error();
			if (existing) {
				Object.assign(existing, c, {
					monitor: { ...status, ok: true, quando: new Date().toISOString() },
				});
				uso.invalidar(existing.id);
				return;
			}
			const account = {
				...c,
				id: randomUUID(),
				monitor: { ...status, ok: true, quando: new Date().toISOString() },
			};
			s.contas.push(account);
			bind?.(s, account);
			return account;
		});
		// The transaction owns the duplicate check. Only its successful insert
		// triggers SMTP, never an OAuth refresh or a failed commit.
		const avisoConexao = added
			? await notify({ repo, tenant, uso }, added, access_token)
			: "ja_conectada";
		return {
			...status,
			avisoConexao,
			mensagemAviso: noticeMessages[avisoConexao],
		};
	}
	async function monitor() {
		const tracked = await repo.monitoredBoxes(tenant);
		for (const c of (await repo.read(tenant)).contas) {
			const delivery = tracked.has(c.id);
			const cursor = c.deliveryCursor;
			const attempt =
				c.avisos || delivery
					? query(
							c,
							"monitor",
							[c.id, c.avisos, ...(delivery ? [{ cursor }] : [])],
							false,
							"monitor",
						)
					: query(c, "status", [], false, "monitor");
			let status = await attempt.catch((error) =>
				error instanceof Limite ? error : undefined,
			);
			if (status instanceof Limite) continue;
			await repo.change(tenant, (s, notices, _, report) => {
				const current = s.contas.find((x) => x.id === c.id);
				if (
					!current ||
					current.ownerId !== c.ownerId ||
					current.email !== c.email ||
					current.usuario !== c.usuario ||
					current.host !== c.host ||
					current.senha !== c.senha ||
					JSON.stringify(current.avisos) !== JSON.stringify(c.avisos)
				)
					return;
				const old = current.monitor;
				if (status) {
					const { cursor, alerts, delivery: batch, ...info } = status;
					if (current.avisos) {
						current.avisos.cursor = cursor;
						notices.push(...alerts);
					}
					if (
						delivery &&
						batch &&
						current.deliveryCursor?.uid === c.deliveryCursor?.uid &&
						current.deliveryCursor?.uidValidity ===
							c.deliveryCursor?.uidValidity
					) {
						current.deliveryCursor = batch.cursor;
						report(current, batch.signals);
					}
					status = info;
				}
				current.monitor = {
					...old,
					deliveryOk: undefined,
					...status,
					quando: new Date().toISOString(),
					ok: !!status,
					novos: !!(
						old &&
						status &&
						old.uidValidity === status.uidValidity &&
						status.uidNext > old.uidNext
					),
				};
			});
		}
	}
	return { credencial, query, monitor, add };
}

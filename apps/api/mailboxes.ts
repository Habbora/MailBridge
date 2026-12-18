import { randomUUID } from "node:crypto";
import { Limite } from "../../packages/core/control";
import { renovar } from "../../packages/core/providers";
import type { TenantContext, MailBackend, AccountInput } from "./context";
import type { Mailbox } from "../../packages/core/models";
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
	) {
		return uso.consultar(
			c.id,
			op,
			args,
			async () => {
				const dados = await backend(await credencial(c), op, args);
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
		const status = await query({ ...c, access_token }, "status", []);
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
		for (const c of (await repo.read(tenant)).contas) {
			let status;
			try {
				status = c.avisos
					? await query(c, "monitor", [c.id, c.avisos])
					: await query(c, "status", []);
			} catch (e) {
				if (e instanceof Limite) continue;
			}
			await repo.change(tenant, (s, notices) => {
				const current = s.contas.find((x) => x.id === c.id);
				if (
					!current ||
					current.email !== c.email ||
					current.host !== c.host ||
					current.senha !== c.senha ||
					JSON.stringify(current.avisos) !== JSON.stringify(c.avisos)
				)
					return;
				const old = current.monitor;
				if (status && current.avisos) {
					const { cursor, alerts, ...info } = status;
					current.avisos.cursor = cursor;
					notices.push(...alerts);
					status = info;
				}
				current.monitor = {
					...old,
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

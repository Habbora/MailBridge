import { attachmentStore } from "./attachments";
import {
	audit,
	auditContext,
	sendHistory,
	sendLimit,
	deliveryStore,
} from "./delivery";
import { authStore } from "./auth";
import { platformStore } from "./platform";
import { panelUsers } from "./users";
import { sql, eq, and, desc, inArray, lt } from "drizzle-orm";
import { isChange } from "../core/tools";
import {
	assignedMailbox,
	type Agent,
	type AgentActivity,
	type Mailbox,
	type MailAlert,
	type AuditEvent,
	type DeliverySignal,
	type SentCopy,
	type ConnectionAttempt,
} from "../core/models";
import { pgTable, uuid, text, bigserial, bigint } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { hash, vault } from "../core/crypto";
import { randomUUID } from "node:crypto";
export const tenants = pgTable("tenants", {
	id: uuid().primaryKey(),
	name: text().notNull(),
	admin: text().notNull(),
	keyCheck: text("key_check").notNull(),
	templates: text(),
});
const fields = () => ({
	id: uuid().primaryKey(),
	tenant: uuid().notNull(),
	payload: text().notNull(),
});
const mailboxes = pgTable("mailboxes", {
	...fields(),
	address: text().notNull(),
});
const agents = pgTable("agents", { ...fields(), digest: text().notNull() });
const drafts = pgTable("drafts", fields());
const receipts = pgTable("proposal_receipts", {
	...fields(),
	created: bigint({ mode: "number" }).notNull(),
});
type Receipt = {
	id: string;
	ownerId: string;
	agent: string;
	account: string;
	status:
		| "sending"
		| "rejected"
		| "superseded"
		| "failed"
		| "sent"
		| "unknown"
		| "expired";
	replacementId?: string;
	sentCopy?: SentCopy;
};
const receiptTTL = 30 * 86400000;
const notifications = pgTable("mail_alerts", {
	seq: bigserial({ mode: "number" }).primaryKey(),
	tenant: uuid().notNull(),
	mailbox: uuid().notNull(),
	validity: text().notNull(),
	uid: bigint({ mode: "number" }).notNull(),
	payload: text().notNull(),
});
const auditLimit = 500;
const attempts = pgTable("connection_attempts", {
	seq: bigserial({ mode: "number" }).primaryKey(),
	tenant: uuid().notNull(),
	ownerId: uuid("owner_id").notNull(),
	payload: text().notNull(),
});
const attemptContext = (tenant: string, ownerId: string) =>
	"connection:" + tenant + ":" + ownerId;
const historyLimit = 50;
export const root = "00000000-0000-4000-8000-000000000001";
import type { State } from "../core/models";
export type { State } from "../core/models";
export function repository(db: PostgresJsDatabase, key: string) {
	const { seal, open } = vault(key);
	const { applySignals, ...delivery } = deliveryStore(db, { seal, open });
	const platform = platformStore(db, key);
	const check = hash("habbora:" + key);
	const auth = authStore(db, check);
	async function schema() {
		const ddl = await Bun.file(import.meta.dir + "/schema.sql").text();
		for (const statement of ddl.split(";"))
			if (statement.trim()) await db.execute(sql.raw(statement));
		const [first] = await db.select().from(tenants).limit(1);
		if (first && first.keyCheck !== check)
			throw Error("Chave diferente da usada pelo banco");
		await auth.schema();
		await platform.schema();
	}
	async function tenantByDigest(digest: string) {
		const [r] = await db
			.select()
			.from(tenants)
			.where(eq(tenants.admin, digest));
		return r;
	}
	const tenant = (admin: string) => tenantByDigest(hash(admin));
	const users = panelUsers(db, tenants, check);
	async function enabled(tenant: string, a: Agent) {
		if (a.ownerId === undefined || a.ownerId === tenant) return true;
		if (!a.ownerId) return false;
		const user = await users.byId(a.ownerId);
		return user?.tenant === tenant && user.active;
	}
	async function agent(bearer: string) {
		const [row] = await db
			.select()
			.from(agents)
			.where(eq(agents.digest, hash(bearer)));
		if (row) {
			const agent = open(row.payload, row.tenant + row.id);
			if (agent.id === row.id && (await enabled(row.tenant, agent)))
				return { tenant: row.tenant, agent };
		}
	}
	async function create(
		name: string,
		admin: string | { digest: string },
		id: string = randomUUID(),
		legacy?: State,
	) {
		await db.transaction(async (tx) => {
			await tx.insert(tenants).values({
				id,
				name,
				admin: typeof admin === "string" ? hash(admin) : admin.digest,
				keyCheck: check,
			});
			await persist(
				tx,
				id,
				{ contas: [], agentes: [], fila: [], historico: [] },
				legacy ?? { contas: [], agentes: [], fila: [], historico: [] },
			);
			// Preserve unattributed imports offline. Never infer the owner from a
			// mutable email, display name, or the current owner of a workspace.
			for (const h of [...(legacy?.historico ?? [])].slice(0, 500).reverse())
				await tx.insert(audit).values({ tenant: id, payload: seal(h, id) });
		});
	}
	async function activeAgent(
		tenant: string,
		id: string,
	): Promise<Agent | undefined> {
		const [row] = await db
			.select()
			.from(agents)
			.where(and(eq(agents.tenant, tenant), eq(agents.id, id)));
		if (!row) return;
		const value = open(row.payload, tenant + row.id);
		return value.id === row.id && (await enabled(tenant, value))
			? value
			: undefined;
	}
	async function authorizedMailboxes(
		tenant: string,
		agentId: string,
		requested?: string,
	): Promise<Mailbox[]> {
		const agent = await activeAgent(tenant, agentId);
		if (!agent) return [];
		const allowed = agent.contas.filter(
			(id) => requested === undefined || id === requested,
		);
		if (!allowed.length) return [];
		const rows = await db
			.select()
			.from(mailboxes)
			.where(and(eq(mailboxes.tenant, tenant), inArray(mailboxes.id, allowed)));
		return rows.flatMap((row) => {
			const mailbox: Mailbox = open(row.payload, tenant + row.id);
			return mailbox.id === row.id &&
				assignedMailbox(tenant, agent.ownerId ?? tenant, agent, mailbox)
				? [mailbox]
				: [];
		});
	}
	async function recentEvents(
		tenant: string,
		ownerId: string,
		tx: Pick<PostgresJsDatabase, "select"> = db,
		limit = auditLimit,
	): Promise<AuditEvent[]> {
		const rows = await tx
			.select({ payload: audit.payload })
			.from(audit)
			.where(and(eq(audit.tenant, tenant), eq(audit.ownerId, ownerId)))
			.orderBy(desc(audit.seq))
			.limit(limit);
		return rows.map((row) => {
			const event: AuditEvent = open(
				row.payload,
				auditContext(tenant, ownerId),
			);
			if (event.ownerId !== ownerId || !(event.mailboxId || event.agentId))
				throw Error("Evento de auditoria incompatível");
			return event;
		});
	}
	async function agentActivity(tenant: string, ownerId: string) {
		const activity = new Map<string, AgentActivity>();
		for (const { agentId, quando, acao, ok, origem } of await recentEvents(
			tenant,
			ownerId,
		)) {
			// A decision in the dashboard is not an agent call. Old IMAP changes
			// shared action names with approvals and cannot be attributed safely.
			if (
				!agentId ||
				!ok ||
				origem === "painel" ||
				(!origem && (acao === "recusado" || acao === "SMTP" || isChange(acao)))
			)
				continue;
			const time = Date.parse(quando);
			if (!Number.isFinite(time)) continue;
			const stamp = new Date(time).toISOString();
			const usage = activity.get(agentId) ?? {};
			if (!usage.primeiroUsoEm || stamp < usage.primeiroUsoEm)
				usage.primeiroUsoEm = stamp;
			if (!usage.ultimoUsoEm || stamp > usage.ultimoUsoEm)
				usage.ultimoUsoEm = stamp;
			activity.set(agentId, usage);
		}
		return activity;
	}
	async function read(
		id: string,
		history: boolean | string | { ownerId: string; sends: boolean } = false,
		tx: Pick<PostgresJsDatabase, "select"> = db,
	): Promise<State> {
		const unpack = (row: { payload: string; id: string }) =>
			open(row.payload, id + row.id);
		const contas = (
			await tx.select().from(mailboxes).where(eq(mailboxes.tenant, id))
		).map(unpack);
		const agentes = (
			await tx.select().from(agents).where(eq(agents.tenant, id))
		).map(unpack);
		const fila = (
			await tx.select().from(drafts).where(eq(drafts.tenant, id))
		).map(unpack);
		const { ownerId, sends } =
			typeof history === "object"
				? history
				: { ownerId: typeof history === "string" ? history : id, sends: false };
		const events = history
			? await recentEvents(
					id,
					ownerId,
					tx,
					sends ? auditLimit + sendLimit : auditLimit,
				)
			: [];
		const historico = events
			.slice(0, auditLimit)
			.map(({ quando, agente, acao, conta, ok }) => ({
				quando,
				agente,
				acao,
				conta,
				ok,
			}));
		const [settings] = await tx
			.select({ templates: tenants.templates })
			.from(tenants)
			.where(eq(tenants.id, id));
		const modelos = settings?.templates
			? open(settings.templates, id + ":templates")
			: undefined;
		return {
			contas,
			agentes,
			fila,
			historico,
			...(sends && { envios: sendHistory(events) }),
			...(modelos ? { modelos } : {}),
		};
	}
	async function persist(
		tx: Pick<PostgresJsDatabase, "insert" | "delete" | "update">,
		tenant: string,
		prev: State,
		next: State,
	) {
		if (
			next.modelos &&
			JSON.stringify(next.modelos) !== JSON.stringify(prev.modelos)
		)
			await tx
				.update(tenants)
				.set({ templates: seal(next.modelos, tenant + ":templates") })
				.where(eq(tenants.id, tenant));
		for (const [table, key] of [
			[mailboxes, "contas"],
			[agents, "agentes"],
			[drafts, "fila"],
		] as const) {
			const old = new Map(
				prev[key].map((v) => [v.id, JSON.stringify(v)] as const),
			);
			for (const v of next[key] ?? []) {
				const previous = old.get(v.id);
				old.delete(v.id);
				if (previous === JSON.stringify(v)) continue;
				const payload = seal(v, tenant + v.id);
				if (previous)
					await tx
						.update(table)
						.set({
							payload,
							...("email" in v
								? { address: hash(tenant + v.email.toLowerCase()) }
								: {}),
						})
						.where(and(eq(table.tenant, tenant), eq(table.id, v.id)));
				else {
					const row = { tenant, id: v.id, payload };
					if ("email" in v)
						await tx.insert(mailboxes).values({
							...row,
							address: hash(tenant + v.email.toLowerCase()),
						});
					else if ("hash" in v)
						await tx.insert(agents).values({ ...row, digest: v.hash });
					else await tx.insert(drafts).values(row);
				}
			}
			for (const id of old.keys())
				await tx
					.delete(table)
					.where(and(eq(table.tenant, tenant), eq(table.id, id)));
		}
	}
	async function alerts(
		tenant: string,
		mailbox: string,
		before = Number.MAX_SAFE_INTEGER,
	) {
		const result = await db
			.select()
			.from(notifications)
			.where(
				and(
					eq(notifications.tenant, tenant),
					eq(notifications.mailbox, mailbox),
					lt(notifications.seq, before),
				),
			)
			.orderBy(desc(notifications.seq))
			.limit(51);
		const items = result.slice(0, 50).map((r) => ({
			...open(
				String(r.payload),
				[tenant, mailbox, r.validity, r.uid].join(":"),
			),
			seq: Number(r.seq),
		}));
		return { items, more: result.length > 50 };
	}
	async function proposalReceipt(
		tenant: string,
		id: string,
	): Promise<Receipt | undefined> {
		const [row] = await db
			.select()
			.from(receipts)
			.where(and(eq(receipts.tenant, tenant), eq(receipts.id, id)));
		if (!row || row.created < Date.now() - receiptTTL) return;
		const receipt: Receipt = open(row.payload, tenant + ":receipt:" + id);
		if (receipt.status === "sending" && row.created < Date.now() - 300000)
			receipt.status = "unknown";
		return receipt;
	}
	async function finishProposal(
		tenant: string,
		id: string,
		status: "sent" | "unknown" | "failed" | "expired",
		sentCopy?: SentCopy,
	) {
		const current = await proposalReceipt(tenant, id);
		if (
			!current ||
			(!["sending", "unknown"].includes(current.status) &&
				!(
					status === "sent" &&
					current.status === "sent" &&
					!current.sentCopy &&
					sentCopy
				))
		)
			throw Error();
		await db
			.update(receipts)
			.set({
				payload: seal(
					{ ...current, status, sentCopy },
					tenant + ":receipt:" + id,
				),
			})
			.where(and(eq(receipts.tenant, tenant), eq(receipts.id, id)));
	}
	async function change<T>(
		id: string,
		fn: (
			state: State,
			alerts: MailAlert[],
			record: (receipt: Receipt) => void,
			report: (mailbox: Mailbox, signals: DeliverySignal[]) => void,
		) => T,
	) {
		return db.transaction(async (tx) => {
			const [owner] = await tx
				.select()
				.from(tenants)
				.where(eq(tenants.id, id))
				.for("update");
			if (!owner) throw Error("Administrador ausente");
			const prev = await read(id, false, tx);
			const state = structuredClone(prev);
			const notices: MailAlert[] = [];
			const outcomes: Receipt[] = [];
			const reports = new Map<Mailbox, DeliverySignal[]>();
			const result = fn(
				state,
				notices,
				(r) => outcomes.push(r),
				(box, signals) => reports.set(box, signals),
			);
			if (outcomes.length) {
				const created = Date.now();
				await tx
					.delete(receipts)
					.where(lt(receipts.created, created - receiptTTL));
				await tx.insert(receipts).values(
					outcomes.map((r) => ({
						id: r.id,
						tenant: id,
						created,
						payload: seal(r, id + ":receipt:" + r.id),
					})),
				);
			}
			for (const old of prev.contas) {
				const box = state.contas.find((c) => c.id === old.id);
				const replaced =
					!box ||
					box.email !== old.email ||
					box.host !== old.host ||
					(box.usuario || box.email) !== (old.usuario || old.email) ||
					box.ownerId !== old.ownerId;
				if (replaced && box) {
					delete box.deliveryCursor;
					delete box.trackOpens;
					delete box.openGeneration;
				}
				if (replaced || old.openGeneration !== box?.openGeneration) {
					await tx
						.update(audit)
						.set({ openDigest: null, ...(replaced && { trackingBox: null }) })
						.where(and(eq(audit.tenant, id), eq(audit.trackingBox, old.id)));
				}
			}
			for (const [box, signals] of reports)
				if (state.contas.includes(box))
					await applySignals(tx, id, box, signals);
			await persist(tx, id, prev, state);
			await platform.mailboxChanges(tx, id, prev.contas, state.contas);
			for (const c of state.contas) {
				const old = prev.contas.find((x) => x.id === c.id);
				if (
					old &&
					(old.email !== c.email ||
						old.host !== c.host ||
						(old.usuario || old.email) !== (c.usuario || c.email))
				)
					await tx.execute(
						sql`delete from mail_alerts where tenant=${id} and mailbox=${c.id}`,
					);
			}
			if (notices.length) {
				await tx
					.insert(notifications)
					.values(
						notices.map((m) => ({
							tenant: id,
							mailbox: m.conta,
							validity: m.uidValidity,
							uid: m.uid,
							payload: seal(m, [id, m.conta, m.uidValidity, m.uid].join(":")),
						})),
					)
					.onConflictDoNothing();
			}
			return result;
		});
	}
	async function log(tenant: string, event: AuditEvent) {
		const { ownerId, mailboxId, agentId } = event;
		if (!ownerId || (!mailboxId && !agentId) || !!mailboxId !== !!event.conta)
			throw Error("Evento de auditoria sem atribuição");
		if (ownerId !== tenant && (await users.byId(ownerId))?.tenant !== tenant)
			throw Error("Responsável indisponível neste espaço");
		return db.transaction(async (tx) => {
			// Serialize attribution with mailbox updates and removals. Only IDs
			// obtained from the trusted operation are accepted, never email lookups.
			const [space] = await tx
				.select({ id: tenants.id })
				.from(tenants)
				.where(eq(tenants.id, tenant))
				.for("share");
			if (!space) throw Error("Espaço indisponível");
			let agent: Agent | undefined;
			if (agentId) {
				const [row] = await tx
					.select()
					.from(agents)
					.where(and(eq(agents.tenant, tenant), eq(agents.id, agentId)));
				if (!row) throw Error("Agente indisponível");
				agent = open(row.payload, tenant + row.id) as Agent;
				if (
					agent.id !== agentId ||
					(agent.ownerId ?? tenant) !== ownerId ||
					agent.nome !== event.agente
				)
					throw Error("Agente incompatível");
			}
			if (mailboxId) {
				const [row] = await tx
					.select()
					.from(mailboxes)
					.where(
						and(eq(mailboxes.tenant, tenant), eq(mailboxes.id, mailboxId)),
					);
				if (!row) throw Error("Caixa indisponível");
				const box: Mailbox = open(row.payload, tenant + row.id);
				if (
					box.id !== mailboxId ||
					(box.ownerId ?? tenant) !== ownerId ||
					box.email !== event.conta ||
					(event.envio?.id &&
						(box.trackOpens ? box.openGeneration : undefined) !==
							event.envio.openGeneration) ||
					(agent && !assignedMailbox(tenant, ownerId, agent, box))
				)
					throw Error("Caixa incompatível");
			}
			const [row] = await tx
				.insert(audit)
				.values({
					tenant,
					ownerId,
					isSend: !!event.envio,
					trackingBox: event.envio?.id ? event.mailboxId : undefined,
					openDigest: event.envio?.pixelDigest,
					payload: seal(event, auditContext(tenant, ownerId)),
				})
				.returning({ seq: audit.seq });
			// Retain both windows without duplicating messages or letting a burst
			// of read-only calls evict the owner's most recent submissions.
			await tx.execute(
				sql`delete from audit where tenant=${tenant} and owner_id=${ownerId}
					and seq in (select seq from audit where tenant=${tenant} and owner_id=${ownerId}
						order by seq desc offset ${auditLimit})
					and (not is_send or seq in (select seq from audit where tenant=${tenant} and owner_id=${ownerId}
						and is_send order by seq desc offset ${sendLimit}))`,
			);
			return row.seq;
		});
	}
	async function connectionAttempts(
		tenant: string,
		ownerId: string,
	): Promise<ConnectionAttempt[]> {
		const rows = await db
			.select({ payload: attempts.payload })
			.from(attempts)
			.where(and(eq(attempts.tenant, tenant), eq(attempts.ownerId, ownerId)))
			.orderBy(desc(attempts.seq))
			.limit(historyLimit);
		return rows.map((row) =>
			open(row.payload, attemptContext(tenant, ownerId)),
		);
	}
	async function recordConnection(
		tenant: string,
		ownerId: string,
		entry: ConnectionAttempt,
	) {
		if (ownerId !== tenant && (await users.byId(ownerId))?.tenant !== tenant)
			throw Error("Proprietário incompatível");
		const {
			quando,
			email,
			host,
			acao,
			ok,
			motivo,
			duracaoMs,
			usuarioPersonalizado,
			total,
		} = entry;
		const payload = seal(
			{
				quando,
				email,
				host,
				acao,
				ok,
				motivo,
				duracaoMs,
				usuarioPersonalizado,
				total,
			},
			attemptContext(tenant, ownerId),
		);
		await db.transaction(async (tx) => {
			await tx
				.select({ id: tenants.id })
				.from(tenants)
				.where(eq(tenants.id, tenant))
				.for("update");
			await tx.insert(attempts).values({ tenant, ownerId, payload });
			await tx.execute(sql`delete from connection_attempts where tenant=${tenant} and owner_id=${ownerId}
				and seq in (select seq from connection_attempts where tenant=${tenant} and owner_id=${ownerId} order by seq desc offset ${historyLimit})`);
		});
	}
	return {
		schema,
		...delivery,
		attachments: attachmentStore(db, key),
		proposalReceipt,
		finishProposal,
		connectionAttempts,
		recordConnection,
		auth,
		platform,
		alerts,
		users,
		create,
		tenant,
		tenantByDigest,
		agent,
		activeAgent,
		agentActivity,
		authorizedMailboxes,
		read,
		change,
		log,
		owners: () => db.select({ id: tenants.id }).from(tenants),
	};
}
export type Repository = ReturnType<typeof repository>;

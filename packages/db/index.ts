import { panelUsers } from "./users";
import { sql, eq, and, desc, inArray, lt } from "drizzle-orm";
import type { Agent, Mailbox, MailAlert } from "../core/models";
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
const notifications = pgTable("mail_alerts", {
	seq: bigserial({ mode: "number" }).primaryKey(),
	tenant: uuid().notNull(),
	mailbox: uuid().notNull(),
	validity: text().notNull(),
	uid: bigint({ mode: "number" }).notNull(),
	payload: text().notNull(),
});
const audit = pgTable("audit", {
	seq: bigserial({ mode: "number" }).primaryKey(),
	tenant: uuid().notNull(),
	payload: text().notNull(),
});
export const root = "00000000-0000-4000-8000-000000000001";
import type { State } from "../core/models";
export type { State } from "../core/models";
export function repository(db: PostgresJsDatabase, key: string) {
	const { seal, open } = vault(key);
	const check = hash("habbora:" + key);
	async function schema() {
		const ddl = await Bun.file(import.meta.dir + "/schema.sql").text();
		for (const statement of ddl.split(";"))
			if (statement.trim()) await db.execute(sql.raw(statement));
		const [first] = await db.select().from(tenants).limit(1);
		if (first && first.keyCheck !== check)
			throw Error("Chave diferente da usada pelo banco");
	}
	async function tenantByDigest(digest: string) {
		const [r] = await db
			.select()
			.from(tenants)
			.where(eq(tenants.admin, digest));
		return r;
	}
	const tenant = (admin: string) => tenantByDigest(hash(admin));
	async function agent(bearer: string) {
		const [row] = await db
			.select()
			.from(agents)
			.where(eq(agents.digest, hash(bearer)));
		if (row)
			return {
				tenant: row.tenant,
				agent: open(row.payload, row.tenant + row.id),
			};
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
		return row ? open(row.payload, tenant + row.id) : undefined;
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
		return rows.map((row) => open(row.payload, tenant + row.id));
	}
	async function read(
		id: string,
		history = false,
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
		const historico = history
			? (
					await tx
						.select()
						.from(audit)
						.where(eq(audit.tenant, id))
						.orderBy(desc(audit.seq))
						.limit(500)
				).map((r) => open(r.payload, id))
			: [];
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
	async function change<T>(
		id: string,
		fn: (state: State, alerts: MailAlert[]) => T,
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
			const result = fn(state, notices);
			await persist(tx, id, prev, state);
			for (const c of state.contas) {
				const old = prev.contas.find((x) => x.id === c.id);
				if (old && (old.email !== c.email || old.host !== c.host))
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
	async function log(tenant: string, event: unknown) {
		await db.transaction(async (tx) => {
			await tx.insert(audit).values({ tenant, payload: seal(event, tenant) });
			await tx.execute(
				sql`delete from audit where tenant=${tenant} and seq in (select seq from audit where tenant=${tenant} order by seq desc offset 500)`,
			);
		});
	}
	return {
		schema,
		alerts,
		users: panelUsers(db, tenants),
		create,
		tenant,
		tenantByDigest,
		agent,
		activeAgent,
		authorizedMailboxes,
		read,
		change,
		log,
		owners: () => db.select({ id: tenants.id }).from(tenants),
	};
}
export type Repository = ReturnType<typeof repository>;

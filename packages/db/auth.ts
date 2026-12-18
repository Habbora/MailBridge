import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, gt, sql } from "drizzle-orm";
import {
	bigint,
	boolean,
	pgTable,
	text,
	timestamp,
	uuid,
} from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { hash, token } from "../core/crypto";
import { rows } from "./platform-common";

const date = (name: string) => timestamp(name, { withTimezone: true });
const timestamps = () => ({
	createdAt: date("created_at").notNull(),
	updatedAt: date("updated_at").notNull(),
});
const user = pgTable("auth_identities", {
	id: uuid().primaryKey(),
	email: text().notNull().unique(),
	name: text().notNull(),
	emailVerified: boolean("verified").notNull(),
	hasPassword: boolean("has_password").notNull().default(true),
	image: text(),
	...timestamps(),
});
const owner = () => ({
	id: uuid().primaryKey(),
	userId: uuid("user_id")
		.notNull()
		.references(() => user.id),
});
const session = pgTable("auth_sessions", {
	...owner(),
	revision: uuid().notNull(),
	token: text().notNull().unique(),
	expiresAt: date("expires_at").notNull(),
	ipAddress: text("ip_address"),
	userAgent: text("user_agent"),
	...timestamps(),
});
const account = pgTable("auth_accounts", {
	...owner(),
	providerId: text("provider_id").notNull(),
	accountId: text("account_id").notNull(),
	accessToken: text("access_token"),
	refreshToken: text("refresh_token"),
	idToken: text("id_token"),
	accessTokenExpiresAt: date("access_expires_at"),
	refreshTokenExpiresAt: date("refresh_expires_at"),
	scope: text(),
	password: text(),
	...timestamps(),
});
const verification = pgTable("auth_verifications", {
	id: uuid().primaryKey(),
	identifier: text().notNull(),
	value: text().notNull(),
	expiresAt: date("expires_at").notNull(),
	...timestamps(),
});
const passkey = pgTable("auth_passkeys", {
	...owner(),
	credentialID: text("credential_id").notNull().unique(),
	publicKey: text("public_key").notNull(),
	name: text(),
	counter: bigint({ mode: "number" }).notNull(),
	deviceType: text("device_type").notNull(),
	backedUp: boolean("backed_up").notNull(),
	transports: text(),
	aaguid: text(),
	createdAt: date("created_at"),
});
export function authStore(db: PostgresJsDatabase, keyCheck: string) {
	return {
		async schema() {
			const ddl = await Bun.file(import.meta.dir + "/auth.sql").text();
			for (const statement of ddl.split(";"))
				if (statement.trim()) await db.execute(sql.raw(statement));
		},
		adapter: () =>
			drizzleAdapter(db, {
				provider: "pg",
				schema: { user, account, session, verification, passkey },
				transaction: true,
			}),
		async prepare(identity: { id: string; email: string }, verified = false) {
			const { id, email } = identity;
			const now = new Date();
			await db
				.insert(user)
				.values({
					id,
					email,
					name: email,
					emailVerified: verified,
					createdAt: now,
					updatedAt: now,
				})
				.onConflictDoNothing();
			const record = (await db.select().from(user).where(eq(user.id, id)))[0];
			if (record?.email !== email) throw Error("Cadastro incompatível.");
			if (verified && !record.emailVerified)
				await db
					.update(user)
					.set({ emailVerified: true, updatedAt: now })
					.where(eq(user.id, id));
		},
		async identity(id: string) {
			return (await db.select().from(user).where(eq(user.id, id)))[0];
		},
		async passwordSet(id: string) {
			await db.update(user).set({ hasPassword: true }).where(eq(user.id, id));
		},
		// An invitation is the only identity with neither a verified address
		// nor a password. Both unique inserts must succeed in the same transaction.
		async invite(
			tenant: string,
			email: string,
			role: "admin" | "operator",
			disabled: string,
		) {
			const id = crypto.randomUUID(),
				revision = crypto.randomUUID(),
				now = new Date();
			await db.transaction(async (tx) => {
				await tx.insert(user).values({
					id,
					email,
					name: email,
					emailVerified: false,
					hasPassword: false,
					createdAt: now,
					updatedAt: now,
				});
				await tx.execute(sql`insert into panel_users(id,tenant,email,password,role,active,revision)
					values (${id},${tenant},${email},${disabled},${role},true,${revision})`);
			});
			return { id, revision };
		},
		async activate(id: string, revision: string, password: string) {
			// Editing a role, disabling the account or accepting another link
			// changes the revision. Never apply a stale invitation.
			const activated = await rows(
				db,
				sql`
				with claimed as (
					update panel_users p set password=${password}, revision=${crypto.randomUUID()}
					where p.id=${id} and p.revision=${revision} and p.active
					  and exists (select 1 from auth_identities a where a.id=p.id and a.email=p.email
					    and not a.verified and not a.has_password)
					returning p.id
				)
				update auth_identities set verified=true, has_password=true, updated_at=now()
				where id in (select id from claimed) returning id`,
			);
			return activated.length === 1;
		},
		// A social login can create its own personal space, never enter another
		// account by matching the email, including during concurrent registration.
		async provision(id: string, email: string) {
			const tenant = crypto.randomUUID(),
				revision = crypto.randomUUID();
			const disabled = await Bun.password.hash(token(), {
				algorithm: "argon2id",
				memoryCost: 19456,
				timeCost: 2,
			});
			await db.transaction(async (tx) => {
				await tx
					.update(user)
					.set({ hasPassword: false })
					.where(eq(user.id, id));
				await tx.execute(
					sql`insert into tenants(id,name,admin,key_check) values (${tenant},${email},${hash(token())},${keyCheck})`,
				);
				await tx.execute(
					sql`insert into panel_users(id,tenant,email,password,role,active,revision) values (${id},${tenant},${email},${disabled},'operator',true,${revision})`,
				);
			});
		},
		sessions(id: string, revision: string) {
			return db
				.select({
					id: session.id,
					userAgent: session.userAgent,
					createdAt: session.createdAt,
					expiresAt: session.expiresAt,
				})
				.from(session)
				.where(
					and(
						eq(session.userId, id),
						eq(session.revision, revision),
						gt(session.expiresAt, new Date()),
					),
				)
				.orderBy(session.createdAt);
		},
		async revoke(userId: string, id?: string) {
			await db
				.delete(session)
				.where(
					and(eq(session.userId, userId), id ? eq(session.id, id) : undefined),
				);
		},
		async unlink(userId: string, provider: string) {
			await db
				.delete(account)
				.where(
					and(eq(account.userId, userId), eq(account.providerId, provider)),
				);
		},
		async accounts(userId: string) {
			return db
				.select({ provider: account.providerId })
				.from(account)
				.where(eq(account.userId, userId));
		},
	};
}

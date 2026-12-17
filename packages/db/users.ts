import { and, eq } from "drizzle-orm";
import { pgTable, text, uuid, boolean } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type { tenants } from "./index";
const users = pgTable("panel_users", {
	id: uuid().primaryKey(),
	tenant: uuid().notNull(),
	email: text().notNull(),
	password: text().notNull(),
	role: text().notNull(),
	active: boolean().notNull(),
	revision: uuid().notNull(),
});
const visible = {
	id: users.id,
	email: users.email,
	role: users.role,
	active: users.active,
};
export function panelUsers(db: PostgresJsDatabase, spaces: typeof tenants) {
	return {
		async find(where: ReturnType<typeof eq>) {
			const [row] = await db
				.select({
					...visible,
					tenant: users.tenant,
					name: spaces.name,
					password: users.password,
					revision: users.revision,
				})
				.from(users)
				.innerJoin(spaces, eq(users.tenant, spaces.id))
				.where(where);
			return row;
		},
		byEmail(email: string) {
			return this.find(eq(users.email, email));
		},
		byId(id: string) {
			return this.find(eq(users.id, id));
		},
		list(tenant: string) {
			return db
				.select(visible)
				.from(users)
				.where(eq(users.tenant, tenant))
				.orderBy(users.email);
		},
		async create(
			tenant: string,
			email: string,
			password: string,
			role: string,
		) {
			await db.insert(users).values({
				tenant,
				email,
				password,
				role,
				id: crypto.randomUUID(),
				revision: crypto.randomUUID(),
				active: true,
			});
		},
		async update(
			tenant: string,
			id: string,
			patch: { active?: boolean; password?: string; role?: string },
			revision?: string,
		) {
			const rows = await db
				.update(users)
				.set({ ...patch, revision: crypto.randomUUID() })
				.where(
					and(
						eq(users.tenant, tenant),
						eq(users.id, id),
						revision ? eq(users.revision, revision) : undefined,
					),
				)
				.returning({ id: users.id });
			if (!rows.length) throw Error("Usuário indisponível");
		},
	};
}

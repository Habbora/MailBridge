import { and, eq, gt, lte, sql } from "drizzle-orm";
import { pgTable, uuid, text, bigint, integer } from "drizzle-orm/pg-core";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { hash, vault } from "../core/crypto";
import type { AttachmentInfo } from "../core/models";

const files = pgTable("temporary_attachments", {
	id: uuid().primaryKey(),
	tenant: uuid().notNull(),
	scopeHash: text("scope_hash").notNull(),
	expires: bigint({ mode: "number" }).notNull(),
	size: integer("size_bytes").notNull(),
	metadata: text().notNull(),
	payload: text().notNull(),
});
type Metadata = {
	agentId?: string;
	info: AttachmentInfo;
	source?: { agent: string; pasta: string; virtual?: string };
};
export function attachmentStore(db: PostgresJsDatabase, key: string) {
	const { seal, open } = vault(key);
	const context = (scope: string, id: string) =>
		"attachment:" + scope + ":" + id;
	const filter = (scope: string, id: string) =>
		and(
			eq(files.id, id),
			eq(files.scopeHash, hash(scope)),
			gt(files.expires, Date.now()),
		);
	return {
		async put(scope: string, metadata: Metadata, content: Buffer) {
			const tenant = JSON.parse(scope)[0];
			const { id, expires, size } = metadata.info;
			const aad = context(scope, id);
			const row = {
				id,
				tenant,
				scopeHash: hash(scope),
				expires,
				size,
				metadata: seal(metadata, aad + ":metadata"),
				payload: seal(content.toString("base64"), aad + ":payload"),
			};
			await db.transaction(async (tx) => {
				// Serialize quota checks across API instances for this tenant.
				await tx.execute(
					sql`select id from tenants where id=${tenant} for update`,
				);
				const [usage] = await tx
					.select({
						count: sql<number>`count(*)`,
						bytes: sql<number>`coalesce(sum(size_bytes),0)`,
					})
					.from(files)
					.where(and(eq(files.tenant, tenant), gt(files.expires, Date.now())));
				if (
					Number(usage.count) >= 1000 ||
					Number(usage.bytes) + size > 128 * 1024 ** 2
				)
					throw Error();
				await tx.insert(files).values(row);
			});
		},
		async metadata(scope: string, id: string): Promise<Metadata> {
			const [row] = await db
				.select({ metadata: files.metadata })
				.from(files)
				.where(filter(scope, id));
			if (!row) throw Error();
			return open(row.metadata, context(scope, id) + ":metadata");
		},
		async content(scope: string, id: string) {
			const [row] = await db
				.select({ payload: files.payload })
				.from(files)
				.where(filter(scope, id));
			if (!row) throw Error();
			return Buffer.from(
				open(row.payload, context(scope, id) + ":payload"),
				"base64",
			);
		},
		async sweep() {
			await db.delete(files).where(lte(files.expires, Date.now()));
		},
	};
}
export type AttachmentStore = ReturnType<typeof attachmentStore>;

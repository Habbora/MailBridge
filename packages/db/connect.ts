import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { repository, root } from "./index";
import { secrets, vault, hash } from "../core/crypto";
export async function connect() {
	const dir = process.env.DATA_DIR ?? "dados";
	const { key, admin } = secrets(dir);
	const digest = admin ? hash(admin) : process.env.MAILBRIDGE_ADMIN_HASH;
	if (!digest || !/^[a-f0-9]{64}$/.test(digest))
		throw Error("Hash administrativo inválido");
	if (!process.env.DATABASE_URL)
		throw Error("Configure DATABASE_URL ou execute o Compose");
	const client = postgres(process.env.DATABASE_URL, { onnotice: () => {} });
	const db = repository(drizzle(client), key);
	await db.schema();
	if (!(await db.owners()).length) {
		const file = Bun.file(dir + "/base.enc");
		const legacy = (await file.exists())
			? vault(key).open(
					Buffer.from(await file.arrayBuffer()).toString("base64"),
				)
			: undefined;
		await db.create("Principal", { digest }, root, legacy);
	}
	if ((await db.tenantByDigest(digest))?.id !== root)
		throw Error("Token principal incompatível com o banco");
	return { db, key, client };
}

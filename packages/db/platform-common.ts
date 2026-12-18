import { sql, type SQL } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { z } from "zod";
import type { Footers, Smtp } from "./platform-types";
import { publicOrigin } from "../core/origin";
import { vault } from "../core/crypto";
import type { Language } from "../core/models";
import { noticeCopy, noticeLanguage } from "./platform-language";

export type Query = Pick<PostgresJsDatabase, "execute">;
// postgres-js returns an array directly. PGlite returns the same rows inside a QueryResult.
export async function rows<T>(db: Query, statement: SQL): Promise<T[]> {
	const result: unknown = await db.execute(statement);
	return Array.isArray(result) ? result : (result as { rows: T[] }).rows;
}
export const smtpSchema = z.strictObject({
	host: z.hostname().max(253),
	port: z.union([z.literal(465), z.literal(587)]),
	from: z.email().max(254),
	user: z
		.string()
		.trim()
		.min(1)
		.max(254)
		.regex(/^[^\r\n\0]+$/),
	password: z.string().min(1).max(2048),
});
export function envSmtp(env = process.env) {
	const parsed = smtpSchema.safeParse({
		host: env.MAILBRIDGE_NOTICE_SMTP_HOST,
		port: Number(env.MAILBRIDGE_NOTICE_SMTP_PORT || 587),
		from: env.MAILBRIDGE_NOTICE_EMAIL,
		user: env.MAILBRIDGE_NOTICE_SMTP_USER || env.MAILBRIDGE_NOTICE_EMAIL,
		password: env.MAILBRIDGE_NOTICE_PASSWORD,
	});
	return parsed.success ? parsed.data : null;
}
export const site = publicOrigin ?? "http://127.0.0.1:8787";
export const defaultFooter: Footers = {
	platform: { enabled: true, text: noticeCopy["pt-BR"].footer },
	customer: { enabled: false, text: "E-mail enviado por MailBridge" },
};
export function settingsStore(db: PostgresJsDatabase, key: string) {
	const { open, seal } = vault(key);
	type Settings = { smtp: Smtp; footers: Footers };
	async function get<K extends keyof Settings>(
		id: K,
		tx: Query = db,
	): Promise<Settings[K] | null> {
		const [s] = await rows<{ payload: string }>(
			tx,
			sql`SELECT payload FROM platform_settings WHERE id=${id}`,
		);
		return s ? open(s.payload, "platform:settings:" + id) : null;
	}
	async function put<K extends keyof Settings>(
		id: K,
		value: Settings[K] | null,
	) {
		if (value === null) {
			await db.execute(sql`DELETE FROM platform_settings WHERE id=${id}`);
			return;
		}
		const payload = seal(value, "platform:settings:" + id);
		await db.execute(sql`INSERT INTO platform_settings(id,payload) VALUES(${id},${payload})
			ON CONFLICT (id) DO UPDATE SET payload=excluded.payload`);
	}
	async function decorate(
		text: string,
		type: keyof Footers = "customer",
		language?: Language,
	) {
		const configured = await get("footers");
		const footer = (configured ?? defaultFooter)[type];
		const localized =
			type === "platform" && !configured
				? noticeCopy[noticeLanguage(language)].footer
				: footer.text;
		const line = localized + " · " + site + "/";
		if (!footer.enabled || text === line || text.endsWith("\n" + line))
			return text;
		return text + "\n\n" + line;
	}
	return {
		get,
		put,
		decorate,
		smtp: async (tx: Query = db) => (await get("smtp", tx)) ?? envSmtp(),
	};
}
// The business timezone is America/Fortaleza (UTC−3 year-round).
export function calendar(now: Date) {
	const local = new Date(now.getTime() - 3 * 3600_000);
	const day = local.toISOString().slice(0, 10);
	const renew = new Date(
		Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1, 3),
	);
	const monday = new Date(day + "T00:00:00Z");
	monday.setUTCDate(monday.getUTCDate() - ((local.getUTCDay() + 6) % 7));
	const end = monday.toISOString().slice(0, 10);
	monday.setUTCDate(monday.getUTCDate() - 7);
	const start = monday.toISOString().slice(0, 10);
	return {
		day,
		period: day.slice(0, 7),
		renews: renew.toISOString(),
		seconds: Math.ceil((renew.getTime() - now.getTime()) / 1000),
		weekly:
			local.getUTCDay() === 1 && local.getUTCHours() < 9
				? null
				: { start, end },
	};
}

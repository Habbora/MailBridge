import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { z } from "zod";
import { hash, token, vault } from "../core/crypto";
import type { Language, Mailbox } from "../core/models";
import {
	calendar,
	rows,
	site,
	type Query,
	type settingsStore,
} from "./platform-common";
import type {
	Delivery,
	DeliveryKind,
	WorkerJob,
	PlatformAdmin,
} from "./platform-types";

import { noticeCopy, noticeLanguage, weeklyText } from "./platform-language";

export { weeklyText };

function confirmationLink(ticket: string, language: Language) {
	const url = new URL("/api/platform/confirm", site);
	url.searchParams.set("ticket", ticket);
	if (language !== "pt-BR") url.searchParams.set("lang", language);
	return url.toString();
}

export function noticeStore(
	db: PostgresJsDatabase,
	key: string,
	settings: ReturnType<typeof settingsStore>,
	clock: () => Date,
) {
	const { seal, open } = vault(key);
	function contact(payload: string, tenant: string, mailbox: string) {
		// The original encrypted contact was just the address. Keep those subscriptions intact.
		const value: string | Pick<Mailbox, "email" | "language"> = open(
			payload,
			"platform:contact:" + tenant + mailbox,
		);
		return typeof value === "string"
			? { email: value, language: "pt-BR" as const }
			: { email: value.email, language: noticeLanguage(value.language) };
	}
	const trusted = new Set(
		(process.env.MAILBRIDGE_NOTICE_IMAP_HOSTS ?? "")
			.split(",")
			.map((h) => h.trim().toLowerCase())
			.filter(Boolean),
	);
	const addressHash = (email: string) =>
		hash("notice:" + email.trim().toLowerCase());
	async function queue(
		tx: Query,
		kind: DeliveryKind,
		mail: Delivery,
		dedup: string,
		ttl = 86400,
		mailbox?: string,
	) {
		if (!z.email().max(254).safeParse(mail.to).success) return false;
		const address = addressHash(mail.to);
		const id = crypto.randomUUID();
		if (kind === "connection" || kind === "removal" || kind === "auth") {
			// Serialize across spaces and mailbox replacements so a new token can't reset the cap.
			await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${address}))`);
			const [n] = await rows<{ count: number }>(
				tx,
				sql`SELECT count(*)::int as count FROM platform_queue
				WHERE address=${address} AND kind=${kind} AND queued_at>now()-interval '24 hours'`,
			);
			if (n.count >= (kind === "auth" ? 12 : 3)) return false;
		}
		const payload = seal(mail, "platform:message:" + id);
		const inserted = await rows(
			tx,
			sql`INSERT INTO platform_queue(id,dedup,kind,address,payload,expires,mailbox)
			VALUES(${id},${hash(dedup)},${kind},${address},${payload},now() + ${ttl}::int * interval '1 second',${mailbox ?? null})
			ON CONFLICT(dedup) DO NOTHING RETURNING id`,
		);
		return inserted.length > 0;
	}
	async function auth(mail: Delivery) {
		return db.transaction((tx) =>
			queue(tx, "auth", mail, "auth:" + hash(mail.to + mail.text), 900),
		);
	}
	async function remove(
		tx: Query,
		tenant: string,
		mailbox: string,
		ready: boolean,
	) {
		const [c] = await rows<{ payload: string; verified: boolean }>(
			tx,
			sql`DELETE FROM platform_contacts
			WHERE tenant=${tenant} AND mailbox=${mailbox} RETURNING payload,verified`,
		);
		// Editing an address may reuse the mailbox UUID. Do not send the previous account's totals.
		await tx.execute(
			sql`DELETE FROM platform_events WHERE tenant=${tenant} AND mailbox=${mailbox}`,
		);
		await tx.execute(
			sql`UPDATE platform_queue SET state='failed', payload=null
			    WHERE mailbox=${mailbox} AND kind IN ('weekly','connection') AND state='waiting'`,
		);
		if (!c?.verified || !ready) return;
		const { email, language } = contact(c.payload, tenant, mailbox);
		const copy = noticeCopy[language];
		await queue(
			tx,
			"removal",
			{
				to: email,
				language,
				subject: copy.removed,
				text: copy.removal,
			},
			"removal:" + crypto.randomUUID(),
		);
	}
	async function add(
		tx: Query,
		tenant: string,
		c: Mailbox,
		ready: boolean,
		legacy = false,
	) {
		// Neither importing a previous installation nor configuring SMTP later
		// should turn past connections into subscriptions. An email address supplied
		// to a custom mail server is not proof of ownership.
		const verified =
			ready &&
			!legacy &&
			((trusted.has(c.host.toLowerCase()) &&
				(!c.usuario || c.usuario === c.email)) ||
				(!!c.ownerId &&
					!!(
						await rows(
							tx,
							sql`SELECT 1 FROM auth_identities a JOIN panel_users p ON p.id=a.id
					WHERE p.id=${c.ownerId} AND p.tenant=${tenant} AND p.active AND a.verified
					AND lower(a.email)=${c.email.toLowerCase()} AND lower(a.email)=lower(p.email)`,
						)
					).length));
		const ticket = verified || !ready || legacy ? null : token();
		const language = noticeLanguage(c.language);
		const payload = seal(
			{ email: c.email, language },
			"platform:contact:" + tenant + c.id,
		);
		const inserted = await rows(
			tx,
			sql`INSERT INTO platform_contacts(tenant,mailbox,address,payload,verified,challenge,valid_until,connected_on)
			VALUES(${tenant},${c.id},${addressHash(c.email)},${payload},${verified},${ticket ? hash(ticket) : null},now()+interval '24 hours',${calendar(clock()).day})
			ON CONFLICT DO NOTHING RETURNING mailbox`,
		);
		if (!inserted.length || legacy || !ready) return;
		const copy = noticeCopy[language];
		const message = [copy.connection, copy.review];
		if (ticket)
			message.push("", copy.verify, confirmationLink(ticket, language));
		await queue(
			tx,
			"connection",
			{
				to: c.email,
				language,
				subject: copy.connected,
				text: message.join("\n"),
			},
			"connection:" + crypto.randomUUID(),
			86400,
			ticket ? c.id : undefined,
		);
	}
	async function mailboxChanges(
		tx: Query,
		tenant: string,
		before: Mailbox[],
		after: Mailbox[],
	) {
		const changed = (a: Mailbox, b?: Mailbox) =>
			!b ||
			b.email !== a.email ||
			b.host !== a.host ||
			(a.usuario || a.email) !== (b.usuario || b.email);
		const removed = before.filter((c) =>
			changed(
				c,
				after.find((x) => x.id === c.id),
			),
		);
		const added = after.filter((c) =>
			changed(
				c,
				before.find((x) => x.id === c.id),
			),
		);
		if (!removed.length && !added.length) return;
		const ready = !!(await settings.smtp(tx));
		for (const c of removed) await remove(tx, tenant, c.id, ready);
		for (const c of added) await add(tx, tenant, c, ready);
	}
	async function importContacts() {
		const previous = await rows<{
			tenant: string;
			id: string;
			payload: string;
		}>(
			db,
			sql`SELECT m.tenant,m.id,m.payload FROM mailboxes m
			LEFT JOIN platform_contacts c ON c.tenant=m.tenant AND c.mailbox=m.id WHERE c.mailbox IS NULL`,
		);
		for (const m of previous)
			await add(db, m.tenant, open(m.payload, m.tenant + m.id), false, true);
	}
	async function verify(ticket: string) {
		const result = await rows(
			db,
			sql`UPDATE platform_contacts SET verified=true, challenge=null, connected_on=${calendar(clock()).day}
			WHERE challenge=${hash(ticket)} AND valid_until>now() RETURNING mailbox`,
		);
		return result.length === 1;
	}
	async function requestVerification(tenant: string, mailbox: string) {
		return db.transaction(async (tx) => {
			const [record] = await rows<{ payload: string }>(
				tx,
				sql`SELECT payload FROM platform_contacts
				WHERE tenant=${tenant} AND mailbox=${mailbox} AND NOT verified FOR UPDATE`,
			);
			if (!record || !(await settings.smtp(tx))) return false;
			const { email, language } = contact(record.payload, tenant, mailbox);
			const copy = noticeCopy[language];
			const ticket = token();
			const queued = await queue(
				tx,
				"connection",
				{
					to: email,
					language,
					subject: copy.confirm,
					text: [
						copy.verify,
						confirmationLink(ticket, language),
						copy.ignore,
					].join("\n"),
				},
				"verify:" + ticket,
				86400,
				mailbox,
			);
			if (queued)
				await tx.execute(sql`UPDATE platform_contacts SET challenge=${hash(ticket)},valid_until=now()+interval '24 hours'
				WHERE tenant=${tenant} AND mailbox=${mailbox}`);
			return queued;
		});
	}
	async function weekly() {
		const week = calendar(clock()).weekly;
		if (!week || !(await settings.smtp())) return;
		await db.transaction(async (tx) => {
			const contacts = await rows<{
				tenant: string;
				mailbox: string;
				payload: string;
				since: string;
			}>(
				tx,
				sql`SELECT tenant,mailbox,payload,connected_on::text as since FROM platform_contacts
				WHERE verified AND connected_on<${week.end} AND (last_report IS NULL OR last_report<${week.start})
				ORDER BY mailbox LIMIT 100 FOR UPDATE SKIP LOCKED`,
			);
			for (const c of contacts) {
				const { email, language } = contact(c.payload, c.tenant, c.mailbox);
				const events = await rows<{
					action: string;
					ok: boolean;
					total: number;
				}>(
					tx,
					sql`SELECT action,ok,sum(total)::int AS total FROM platform_events
					WHERE tenant=${c.tenant} AND mailbox=${c.mailbox} AND day>=${week.start} AND day>=${c.since} AND day<${week.end}
					GROUP BY action,ok ORDER BY action,ok`,
				);
				await queue(
					tx,
					"weekly",
					{
						to: email,
						language,
						subject: noticeCopy[language].weekly,
						text: weeklyText(week.start, week.end, events, language),
					},
					["weekly", c.tenant, c.mailbox, week.start].join(":"),
					7 * 86400,
					c.mailbox,
				);
				await tx.execute(
					sql`UPDATE platform_contacts SET last_report=${week.start} WHERE tenant=${c.tenant} AND mailbox=${c.mailbox}`,
				);
			}
		});
	}
	async function claim(): Promise<WorkerJob | undefined> {
		const [job] = await rows<
			Pick<WorkerJob, "id" | "tries" | "kind"> & { payload: string }
		>(
			db,
			sql`UPDATE platform_queue
			SET state='sending', run_at=now()+interval '5 minutes', tries=tries+1 WHERE id=(
				SELECT id FROM platform_queue WHERE state IN ('waiting','sending') AND run_at<=now() AND expires>now() AND tries<5
				ORDER BY (kind='auth') DESC,queued_at LIMIT 1 FOR UPDATE SKIP LOCKED
			) RETURNING id,tries,kind,payload`,
		);
		if (!job) return;
		return {
			id: job.id,
			tries: job.tries,
			kind: job.kind,
			...open(job.payload, "platform:message:" + job.id),
		};
	}
	async function complete(job: WorkerJob, ok: boolean) {
		const state = ok ? "sent" : job.tries >= 5 ? "failed" : "waiting";
		await db.execute(sql`UPDATE platform_queue SET state=${state}, payload=CASE WHEN ${state === "waiting"} THEN payload ELSE NULL END,
			run_at=now() + ${30 * 2 ** (job.tries - 1)}::int * interval '1 second'
			WHERE id=${job.id} AND state='sending' AND tries=${job.tries}`);
	}
	async function cleanup() {
		await db.execute(sql`UPDATE platform_queue SET state='failed',payload=null
			WHERE state IN ('waiting','sending') AND run_at<now() AND (expires<=now() OR tries>=5)`);
		await db.execute(
			sql`DELETE FROM platform_queue WHERE queued_at<now()-interval '40 days'`,
		);
		await db.execute(
			sql`DELETE FROM platform_events WHERE day < current_date - 90`,
		);
		await db.execute(
			sql`DELETE FROM platform_reservations WHERE expires<now()`,
		);
	}
	async function stats() {
		const result: PlatformAdmin["queue"] = {
			waiting: 0,
			sending: 0,
			sent: 0,
			failed: 0,
		};
		for (const row of await rows<{ state: keyof typeof result; n: number }>(
			db,
			sql`SELECT state,count(*)::int AS n FROM platform_queue
			WHERE queued_at>=now()-interval '7 days' GROUP BY state`,
		))
			result[row.state] = row.n;
		return result;
	}
	return {
		mailboxChanges,
		contactLanguage: (
			payload: string | null,
			tenant: string,
			mailbox: string,
		) =>
			payload ? contact(payload, tenant, mailbox).language : ("pt-BR" as const),
		importContacts,
		auth,
		queue,
		verify,
		requestVerification,
		weekly,
		claim,
		complete,
		cleanup,
		stats,
	};
}

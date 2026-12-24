import { sql } from "drizzle-orm";
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { Limite } from "../core/control";
import { vault } from "../core/crypto";
import { calendar, rows, settingsStore, type Query } from "./platform-common";
import { noticeStore } from "./platform-notices";
import { quotaNotice } from "./platform-language";
import {
	freePlan,
	categories,
	categoryLabels,
	type Category,
	type Subscription,
	type Plan,
	type PlatformUser,
} from "./platform-types";
import type { Mailbox } from "../core/models";

const columns = sql`id,name,price_cents AS "priceCents",consultas,alteracoes,envios`;
export function platformStore(
	db: PostgresJsDatabase,
	key: string,
	clock = () => new Date(),
) {
	const settings = settingsStore(db, key);
	const notices = noticeStore(db, key, settings, clock);
	const { open } = vault(key);
	async function schema() {
		const ddl = await Bun.file(import.meta.dir + "/platform.sql").text();
		for (const stmt of ddl.split(";"))
			if (stmt.trim()) await db.execute(sql.raw(stmt));
		await notices.importContacts();
	}
	function plans() {
		return rows<Plan>(
			db,
			sql`SELECT ${columns} FROM platform_plans ORDER BY price_cents,id`,
		);
	}
	async function savePlan(plan: Plan) {
		if (plan.id === freePlan && plan.priceCents !== 0)
			throw Error("O plano padrão deve ser gratuito.");
		await db.execute(sql`INSERT INTO platform_plans(id,name,price_cents,consultas,alteracoes,envios)
			VALUES(${plan.id},${plan.name},${plan.priceCents},${plan.consultas},${plan.alteracoes},${plan.envios})
			ON CONFLICT(id) DO UPDATE SET name=excluded.name,price_cents=excluded.price_cents,
			consultas=excluded.consultas,alteracoes=excluded.alteracoes,envios=excluded.envios`);
	}
	async function assign(id: string, plan: string) {
		const result = await rows(
			db,
			sql`INSERT INTO platform_subscriptions(tenant,subscriber,plan)
			SELECT tenant,id,${plan} FROM panel_users WHERE id=${id}
			ON CONFLICT (tenant,subscriber) DO UPDATE SET plan=excluded.plan RETURNING subscriber`,
		);
		if (!result.length) throw Error("Usuário indisponível.");
	}
	async function setActive(id: string, active: boolean) {
		const result = await rows(
			db,
			sql`UPDATE panel_users SET active=${active},revision=${crypto.randomUUID()}
			WHERE id=${id} RETURNING id`,
		);
		if (!result.length) throw Error("Usuário indisponível.");
	}
	async function users(search: string, page: number) {
		return rows<PlatformUser>(
			db,
			sql`SELECT p.id,p.email,p.active,coalesce(s.plan,${freePlan}::uuid) AS plan,
			json_build_object('consultas',coalesce(max(m.used) filter (where m.category='consultas'),0),
				'alteracoes',coalesce(max(m.used) filter (where m.category='alteracoes'),0),
				'envios',coalesce(max(m.used) filter (where m.category='envios'),0)) AS used
			FROM panel_users p LEFT JOIN platform_subscriptions s ON p.id=s.subscriber AND p.tenant=s.tenant
			LEFT JOIN platform_monthly m ON m.tenant=p.tenant AND m.subscriber=p.id AND m.period=${calendar(clock()).period}
			WHERE strpos(lower(p.email),lower(${search}))>0 GROUP BY p.id,s.plan ORDER BY p.email LIMIT 25 OFFSET ${page * 25}`,
		);
	}
	async function pending(tenant: string, owner: string) {
		const contacts = await rows<{ id: string; payload: string }>(
			db,
			sql`SELECT m.id,m.payload FROM platform_contacts c
			INNER JOIN mailboxes m ON m.id=c.mailbox AND m.tenant=c.tenant WHERE c.tenant=${tenant} AND NOT c.verified`,
		);
		return contacts.flatMap((c) => {
			const box: Mailbox = open(c.payload, tenant + c.id);
			return (box.ownerId ?? tenant) === owner
				? [{ id: c.id, email: box.email }]
				: [];
		});
	}
	async function getPlan(
		tx: Query,
		tenant: string,
		subscriber: string,
		lock = false,
	) {
		if (lock) {
			// Serialize all outstanding credit reservations for one subscriber, across workers.
			await tx.execute(sql`INSERT INTO platform_subscriptions(tenant,subscriber,plan)
				VALUES(${tenant},${subscriber},${freePlan}) ON CONFLICT DO NOTHING`);
			await tx.execute(
				sql`SELECT 1 FROM platform_subscriptions WHERE tenant=${tenant} AND subscriber=${subscriber} FOR UPDATE`,
			);
		}
		const [plan] = await rows<Plan>(
			tx,
			sql`SELECT ${columns} FROM platform_plans WHERE id=coalesce(
			(SELECT plan FROM platform_subscriptions WHERE tenant=${tenant} AND subscriber=${subscriber}),${freePlan}::uuid)`,
		);
		return plan;
	}
	async function summary(
		tenant: string,
		subscriber = tenant,
	): Promise<Subscription> {
		const { period, renews } = calendar(clock());
		const plan = await getPlan(db, tenant, subscriber);
		const counts = await rows<{ category: Category; used: number }>(
			db,
			sql`SELECT category,used FROM platform_monthly
			WHERE tenant=${tenant} AND subscriber=${subscriber} AND period=${period}`,
		);
		const used = { consultas: 0, alteracoes: 0, envios: 0 };
		for (const item of counts) used[item.category] = item.used;
		return { period, renews, plan, used };
	}
	async function reserve(
		tenant: string,
		owner: string | undefined,
		mailbox: string,
		action: string,
		category?: Category,
	) {
		const subscriber = owner || tenant;
		const { period, day, seconds } = calendar(clock());
		const id = crypto.randomUUID();
		if (category && !categories.includes(category))
			throw Error("Categoria indisponível");
		const plan = await db.transaction(async (tx) => {
			if (subscriber !== tenant) {
				const [u] = await rows(
					tx,
					sql`SELECT 1 FROM panel_users WHERE id=${subscriber} AND tenant=${tenant} AND active`,
				);
				if (!u) throw Error("Usuário indisponível");
			}
			if (!category) return;
			const plan = await getPlan(tx, tenant, subscriber, true);
			const [counts] = await rows<{ used: number; pending: number }>(
				tx,
				sql`SELECT
				coalesce((SELECT used FROM platform_monthly WHERE tenant=${tenant} AND subscriber=${subscriber}
					AND period=${period} AND category=${category}),0) AS used,
				(SELECT count(*)::int FROM platform_reservations WHERE tenant=${tenant} AND subscriber=${subscriber}
					AND period=${period} AND category=${category} AND expires>now()) AS pending`,
			);
			if (counts.used + counts.pending >= plan[category]) {
				const exhausted = counts.used >= plan[category];
				const err = new Limite(
					exhausted ? seconds : 30,
					exhausted ? "monthly" : "reservation",
					(
						{
							consultas: "queries",
							alteracoes: "changes",
							envios: "sentEmails",
						} as const
					)[category],
				);
				err.message = exhausted
					? "Franquia mensal de " +
						categoryLabels[category].toLowerCase() +
						" esgotada. Consulte sua assinatura no MailBridge."
					: "Há operações em andamento usando o saldo da franquia. Tente novamente em instantes.";
				throw err;
			}
			await tx.execute(sql`INSERT INTO platform_reservations(id,tenant,subscriber,period,category)
				VALUES(${id},${tenant},${subscriber},${period},${category})`);
			return plan;
		});
		let done: Promise<void> | undefined;
		return (ok: boolean) =>
			(done ??= db.transaction(async (tx) => {
				if (category && plan) {
					const released = await rows(
						tx,
						sql`DELETE FROM platform_reservations WHERE id=${id} RETURNING id`,
					);
					if (!released.length) return;
					if (ok) {
						const [{ used }] = await rows<{ used: number }>(
							tx,
							sql`INSERT INTO platform_monthly(tenant,subscriber,period,category,used)
						VALUES(${tenant},${subscriber},${period},${category},1) ON CONFLICT(tenant,subscriber,period,category)
						DO UPDATE SET used=platform_monthly.used+1 RETURNING used`,
						);
						const limit = plan[category],
							threshold =
								used >= limit ? 100 : used === Math.ceil(limit * 0.8) ? 80 : 0;
						if (threshold && (await settings.smtp(tx))) {
							const [user] = await rows<{
								email: string;
								contact: string | null;
							}>(
								tx,
								sql`SELECT p.email,c.payload AS contact FROM panel_users p JOIN auth_identities a ON p.id=a.id
								LEFT JOIN platform_contacts c ON c.tenant=p.tenant AND c.mailbox=${mailbox || null}
								WHERE p.id=${subscriber} AND p.tenant=${tenant} AND p.active AND a.verified AND lower(p.email)=lower(a.email)`,
							);
							if (user)
								await notices.queue(
									tx,
									"threshold",
									{
										to: user.email,
										...quotaNotice(
											notices.contactLanguage(user.contact, tenant, mailbox),
											category,
											threshold,
											used,
											limit,
										),
									},
									[
										"limit",
										tenant,
										subscriber,
										period,
										category,
										threshold,
									].join(":"),
								);
						}
					}
				}
				if (mailbox)
					await tx.execute(sql`INSERT INTO platform_events(tenant,mailbox,day,action,ok)
				VALUES(${tenant},${mailbox},${day},${action},${ok})
				ON CONFLICT(tenant,mailbox,day,action,ok) DO UPDATE SET total=platform_events.total+1`);
			}));
	}
	return {
		schema,
		settings,
		notices,
		mailboxChanges: notices.mailboxChanges,
		decorate: settings.decorate,
		plans,
		savePlan,
		assign,
		users,
		setActive,
		summary,
		reserve,
		pending,
	};
}
export type PlatformStore = ReturnType<typeof platformStore>;

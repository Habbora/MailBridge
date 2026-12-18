import nodemailer from "nodemailer";
import { z } from "zod";
import { mailEndpoint } from "../../packages/core/mail-endpoint";
import type { Language } from "../../packages/core/models";
import {
	noticeCopy,
	noticeLanguage,
} from "../../packages/db/platform-language";
import type { PlatformStore } from "../../packages/db/platform";
import {
	defaultFooter,
	envSmtp,
	site,
	smtpSchema,
} from "../../packages/db/platform-common";
import type {
	PlatformAdmin,
	Smtp,
	WorkerJob,
} from "../../packages/db/platform-types";
import { json } from "./http";

const quota = z.number().int().min(0).max(100_000_000);
const line = z
	.string()
	.trim()
	.min(1)
	.max(140)
	.regex(/^[^\x00-\x1F\x7F\u2028\u2029<>]+$/);
const footer = z.strictObject({ enabled: z.boolean(), text: line });
const plan = z.strictObject({
	id: z.uuid().optional(),
	name: line.max(48),
	priceCents: quota,
	consultas: quota,
	alteracoes: quota,
	envios: quota,
});
type Actor = { tenant: string; user?: string; super: boolean };
async function transport(config: Smtp) {
	return nodemailer.createTransport({
		...(await mailEndpoint(config.host, undefined, "")),
		secure: config.port === 465,
		port: config.port,
		requireTLS: true,
		forceAuth: true,
		tls: { minVersion: "TLSv1.2", rejectUnauthorized: true },
		connectionTimeout: 10_000,
		greetingTimeout: 10_000,
		socketTimeout: 30_000,
		disableFileAccess: true,
		disableUrlAccess: true,
		auth: { user: config.user, pass: config.password },
	});
}
async function send(config: Smtp, job: WorkerJob) {
	const client = await transport(config);
	try {
		await client.sendMail({
			from: { name: "MailBridge", address: config.from },
			to: job.to,
			subject: job.subject,
			text: job.text,
			messageId: "<" + job.id + "@" + config.from.split("@")[1] + ">",
		});
	} finally {
		client.close();
	}
}
export function platformService(store: PlatformStore, deliverMessage = send) {
	const { notices, settings } = store;
	const smtpReady = async () => !!(await settings.smtp());
	let busy = false;
	async function deliver() {
		if (busy) return;
		busy = true;
		try {
			const smtp = await settings.smtp();
			if (!smtp) return;
			for (let i = 0; i < 20; i++) {
				const job = await notices.claim();
				if (!job) break;
				let ok = false;
				try {
					await deliverMessage(smtp, {
						...job,
						text: await settings.decorate(job.text, "platform", job.language),
					});
					ok = true;
				} catch {
					// SMTP failures can contain credentials, recipient details or reset links.
				}
				await notices.complete(job, ok);
			}
		} finally {
			busy = false;
		}
	}
	async function sendAuth(
		to: string,
		subject: string,
		text: string,
		language?: Language,
	) {
		if (!(await smtpReady())) throw Error("Configure o SMTP da plataforma.");
		const message = z
			.strictObject({
				to: z.email().max(254),
				subject: line,
				text: z.string().min(1).max(16000),
			})
			.parse({ to, subject, text });
		if (await notices.auth({ ...message, language: noticeLanguage(language) }))
			void deliver().catch(() => {});
	}
	async function tick() {
		await notices.cleanup();
		await notices.weekly();
		void deliver().catch(() => {});
	}
	async function admin(): Promise<PlatformAdmin> {
		const saved = await settings.get("smtp");
		const config = saved ?? envSmtp();
		return {
			smtp: config
				? {
						from: config.from,
						host: config.host,
						port: config.port,
						user: config.user,
						source: saved ? "panel" : "environment",
					}
				: null,
			queue: await notices.stats(),
			footers: (await settings.get("footers")) ?? defaultFooter,
			plans: await store.plans(),
			origin: site,
		};
	}
	async function route(path: string, body: unknown, actor: Actor) {
		if (path === "/platform/status") {
			const subscriber = actor.user ?? actor.tenant;
			const sub = await store.summary(actor.tenant, subscriber);
			const pending = (await smtpReady())
				? await store.pending(actor.tenant, subscriber)
				: [];
			return json({ ...sub, pending });
		}
		if (path === "/platform/verify") {
			const { id } = z.strictObject({ id: z.uuid() }).parse(body);
			const boxes = await store.pending(
				actor.tenant,
				actor.user ?? actor.tenant,
			);
			if (!boxes.some((c) => c.id === id)) return json({}, 403);
			if (!(await notices.requestVerification(actor.tenant, id)))
				return json(
					{ erro: "Limite de confirmações atingido ou serviço indisponível." },
					429,
				);
			return json({});
		}
		if (!actor.super)
			return json(
				{ erro: "Apenas o administrador geral pode acessar esta área." },
				403,
			);
		switch (path) {
			case "/platform/admin":
				return json(await admin());
			case "/platform/users": {
				const q = z
					.strictObject({
						search: z.string().max(254).default(""),
						page: z.number().int().min(0).max(1_000_000).default(0),
					})
					.parse(body);
				return json(await store.users(q.search, q.page));
			}
			case "/platform/active": {
				const { id, active } = z
					.strictObject({ id: z.uuid(), active: z.boolean() })
					.parse(body);
				await store.setActive(id, active);
				break;
			}
			case "/platform/plan": {
				const p = plan.parse(body);
				await store.savePlan({ ...p, id: p.id ?? crypto.randomUUID() });
				break;
			}
			case "/platform/assign": {
				const { id, plan } = z
					.strictObject({ id: z.uuid(), plan: z.uuid() })
					.parse(body);
				await store.assign(id, plan);
				break;
			}
			case "/platform/footers": {
				const data = z
					.strictObject({ platform: footer, customer: footer })
					.parse(body);
				await settings.put("footers", data);
				break;
			}
			case "/platform/smtp": {
				const smtp = smtpSchema.parse(body);
				try {
					const client = await transport(smtp);
					try {
						await client.verify();
					} finally {
						client.close();
					}
				} catch {
					return json(
						{
							erro: "Não foi possível verificar o SMTP. Confira o host, a porta e as credenciais.",
						},
						400,
					);
				}
				await settings.put("smtp", smtp);
				break;
			}
			case "/platform/smtp/reset": {
				await settings.put("smtp", null);
				break;
			}
			default:
				return json({}, 404);
		}
		return json({});
	}
	// E-mail scanners may visit links. Only an explicit POST may consume the token.
	async function confirm(req: Request) {
		if (!["GET", "POST"].includes(req.method)) return json({}, 405);
		const post = req.method === "POST";
		const query = new URL(req.url).searchParams;
		const data = post ? await req.formData() : query;
		const language = noticeLanguage(data.get("lang") ?? query.get("lang"));
		const copy = noticeCopy[language];
		const parsed = z
			.string()
			.regex(/^[a-f0-9]{64}$/)
			.safeParse(data.get("ticket"));
		const ok = parsed.success && (!post || (await notices.verify(parsed.data)));
		const html = !ok
			? copy.expired
			: post
				? copy.confirmed
				: `<p>${copy.explanation}</p><form method="post" action="/api/platform/confirm"><input name="ticket" type="hidden" value="${parsed.data}"><input name="lang" type="hidden" value="${language}"><button>${copy.button}</button></form>`;
		return new Response(
			`<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>MailBridge · ${copy.title}</title><style>body{font:17px/1.5 system-ui;max-width:32em;margin:10vh auto;padding:20px;color:#143243}button{padding:14px 20px;background:#007568;color:white;border:0;border-radius:10px;font:inherit;cursor:pointer}</style><h1>MailBridge</h1>${html}</html>`,
			{
				status: ok ? 200 : 400,
				headers: {
					"Cache-Control": "no-store",
					"Content-Type": "text/html; charset=utf-8",
					"Content-Language": language,
					"Referrer-Policy": "no-referrer",
					"Content-Security-Policy":
						"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
				},
			},
		);
	}
	return {
		route,
		confirm,
		plans: async () => json({ plans: await store.plans() }),
		tick,
		deliver,
		smtpReady,
		sendAuth,
	};
}

import { pdfUploads } from "./chat-pdf";
import { lookup, stage, scopeFor } from "./attachments";
import { manager } from "./manager";
import { platformService } from "./platform";
import { pluginDownload } from "../web/docs-path";
import { webHeaders, webResource } from "../web/routes";
import { Elysia } from "elysia";
import type Redis from "ioredis";
import { z } from "zod";
import type { Repository } from "../../packages/db";
import { controle, Limite } from "../../packages/core/control";
import { limitFailure } from "../../packages/core/mcp-errors";
import { fluxo, enviar } from "../../packages/core/providers";
import { consultar } from "../../packages/core/mail";
import { toolsFor } from "./agent-tools";
import { json } from "./http";
import { panelAuth, panelCookie, withCookie } from "./users";
import {
	acceptsOrigin,
	publicOrigin,
	challenge,
} from "../../packages/core/origin";
import { mcpOAuth } from "./chatgpt";
import { mailboxes } from "./mailboxes";
import { ConnectionFailure } from "./connection-report";
import {
	finishMailbox,
	mailboxResult,
	mailboxSession,
	receiveMailbox,
} from "./mailbox-oauth";
import { connectionNotices } from "./connection-notice";
import { adminRoutes } from "./admin";
import { decisions } from "./decisions";
import type { MailBackend, Sender } from "./context";
const protectedHeaders = {
	...webHeaders,
	"Cache-Control": "private, no-store",
};
const noContent = (status: number) =>
	new Response(null, { status, headers: protectedHeaders });
type Access = "session" | "admin" | "super";
const frontendChecks = new Map<string, Access>([
	["/internal/frontend/session", "session"],
	["/internal/frontend/admin", "admin"],
	["/internal/frontend/super", "super"],
]);
export function app(
	repo: Repository,
	redis: Redis,
	key: string,
	backend: MailBackend = consultar,
	send: Sender = enviar,
	standalone = process.env.MAILBRIDGE_MODE === "api",
) {
	const uploads = pdfUploads(repo, redis, key);
	const oauth = fluxo();
	const chat = mcpOAuth(redis, repo);
	const sessions = new Map<string, ReturnType<typeof session>>();
	const shared = { active: 0 };
	const common = controle(redis, key, "global");
	const platform = platformService(repo.platform);
	const fallback = connectionNotices(send, common);
	const notify: typeof fallback = async (...args) =>
		(await platform.smtpReady()) ? "enfileirado" : fallback(...args);
	const panel = panelAuth(repo, redis, common, undefined, platform);
	// Shared by the integrated server and Nginx auth_request. A successful
	// check grants only this resource, never access to a subsequent API call.
	async function checkFrontend(req: Request, access: Access) {
		const cookie = panelCookie(req);
		const owner = cookie && (await panel.identify(cookie));
		if (!owner) return 401;
		const { role } = panel.identity(owner);
		if (
			role === "super" ||
			access === "session" ||
			(access === "admin" && role === "admin")
		)
			return 204;
		return 403;
	}
	async function serveWeb(
		req: Request,
		url: URL,
		resource: NonNullable<ReturnType<typeof webResource>>,
	) {
		if (resource.access !== "public") {
			const status = await checkFrontend(req, resource.access);
			if (status === 401 && resource.login) {
				// Only the fixed login target may select the post-login path.
				const target = new URL(resource.login, url);
				for (const field of ["mcp", "lang"]) {
					const value = url.searchParams.get(field);
					if (value) target.searchParams.set(field, value);
				}
				return new Response(null, {
					status: 302,
					headers: {
						...protectedHeaders,
						Location: target.pathname + target.search,
					},
				});
			}
			if (status !== 204) return noContent(status);
		}
		const file = Bun.file("apps/web/dist" + resource.file);
		if (!(await file.exists())) return noContent(404);
		if (resource.file === "/mailbridge-plugin.zip") {
			const download = await pluginDownload("apps/web/dist");
			for (const [key, value] of Object.entries(webHeaders))
				download.headers.set(key, value);
			return download;
		}
		return new Response(file, {
			headers:
				resource.access === "public"
					? { ...webHeaders, "Cache-Control": "no-cache" }
					: protectedHeaders,
		});
	}
	function session(tenant: string) {
		const uso = controle(redis, key, tenant, process.env, Date.now, shared);
		const ctx = { tenant, repo, uso };
		const { credencial, query, monitor, add } = mailboxes(ctx, backend, notify);
		const decide = decisions(ctx, credencial, send, query);
		const admin = adminRoutes(ctx, { query, add, decide });
		return {
			admin,
			monitor,
			query,
			uso,
			add,
			credencial,
			manager: manager(ctx, redis, oauth, add),
		};
	}
	function get(id: string) {
		if (!sessions.has(id)) sessions.set(id, session(id));
		return sessions.get(id)!;
	}
	let busy = false;
	async function monitor() {
		if (busy) return;
		busy = true;
		try {
			await platform.tick();
			for (const t of await repo.owners()) await get(t.id).monitor();
		} finally {
			busy = false;
		}
	}
	const bootId = crypto.randomUUID();
	const api = new Elysia()
		.onError(() => json({ erro: "Serviço temporariamente indisponível." }, 503))
		.all(
			"/*",
			async ({ request: req, server }) => {
				const url = new URL(req.url);
				// Public, credential-free image. A mail client may supply a different
				// Origin. Never use its cookies, IP, user agent or referrer.
				if (
					(req.method === "GET" || req.method === "HEAD") &&
					url.pathname.startsWith("/api/open/")
				) {
					const match = /^\/api\/open\/([a-f0-9]{64})\.gif$/.exec(url.pathname);
					if (
						req.method === "GET" &&
						match &&
						publicOrigin &&
						url.host === new URL(publicOrigin).host
					) {
						try {
							await common.consumir("open", "global", 600);
							await repo.recordOpen(match[1]);
						} catch {
							// Every request gets the same image, including expired links.
						}
					}
					return new Response(
						req.method === "GET"
							? Buffer.from(
									"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
									"base64",
								)
							: null,
						{
							headers: {
								"Content-Type": "image/gif",
								"Cache-Control": "private, no-store, max-age=0",
								"X-Content-Type-Options": "nosniff",
								"Referrer-Policy": "no-referrer",
							},
						},
					);
				}
				if (
					url.pathname !== "/api/attachments/upload" &&
					req.body &&
					(!req.headers.has("content-length") ||
						Number(req.headers.get("content-length")) > 65536)
				) {
					const reader = req.body.getReader();
					let n = 0;
					const chunks: Uint8Array[] = [];
					while (true) {
						const { value, done } = await reader.read();
						if (done) break;
						n += value.length;
						if (n > 65536) {
							void reader.cancel();
							return json({}, 413);
						}
						chunks.push(value);
					}
					req = new Request(req.url, {
						method: req.method,
						headers: req.headers,
						body: Buffer.concat(chunks),
						signal: req.signal,
					});
				}
				const issuer = publicOrigin ?? url.origin;
				const origin = req.headers.get("origin");
				const internal =
					standalone &&
					url.pathname === "/internal/agent" &&
					req.method === "POST" &&
					!origin;
				if (url.pathname === "/healthz" || url.pathname === "/api/healthz")
					return new Response("ok", {
						headers: {
							"Cache-Control": "no-store",
							"X-MailBridge-Instance": bootId,
						},
					});
				if (url.pathname.startsWith("/internal/frontend/")) {
					const access = frontendChecks.get(url.pathname);
					if (!standalone || !access) return noContent(404);
					if (req.method !== "GET" || origin !== null) return noContent(403);
					return noContent(await checkFrontend(req, access));
				}
				if (url.pathname.startsWith("/api/auth/"))
					return await panel.authRoute(req);
				if (!internal && !acceptsOrigin(url, origin)) return json({}, 403);
				if (url.pathname === "/api/platform/plans" && req.method === "GET")
					return await platform.plans();
				if (url.pathname === "/api/platform/confirm")
					return await platform.confirm(req);
				if (!standalone && ["GET", "HEAD"].includes(req.method)) {
					const resource = webResource(url.pathname);
					if (resource) return serveWeb(req, url, resource);
					if (/^\/(app|assets|private|admin|super)\//.test(url.pathname))
						return noContent(404);
				}
				try {
					if (
						url.pathname.startsWith("/.well-known/oauth-") ||
						[
							"/api/oauth/authorize",
							"/api/oauth/token",
							"/api/oauth/register",
						].includes(url.pathname)
					) {
						if (!url.pathname.startsWith("/.well-known/"))
							await common.consumir("oauth", "chatgpt", 300);
						return await chat.route(req, url, issuer);
					}
					if (url.pathname === "/oauth/callback" && req.method === "GET")
						return receiveMailbox(
							oauth,
							url.searchParams,
							req.headers.get("accept-language") ?? undefined,
						);
					if (
						url.pathname === "/api/oauth/mailbox-return" &&
						req.method === "GET"
					)
						return mailboxResult(
							req.headers.get("accept-language") ?? undefined,
						);
					const auth = req.headers.get("authorization") ?? "";
					if (
						req.method === "POST" &&
						url.pathname === "/api/attachments/upload" &&
						auth.startsWith("Upload ")
					) {
						return json(await uploads.receive(req, auth.slice(7)));
					}
					const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
					const negar = async () => {
						await common.consumir(
							"invalido",
							server?.requestIP(req)?.address ?? "local",
							15,
						);
						return json({}, 401);
					};
					if (internal || (!standalone && url.pathname === "/mcp")) {
						const identity = bearer.startsWith("access_")
							? await chat.identify(bearer, issuer)
							: await repo.agent(bearer);
						if (!identity) {
							const denied = await negar();
							denied.headers.set("WWW-Authenticate", challenge(issuer));
							return denied;
						}
						const { agent, tenant } = identity;
						const {
							uso,
							query,
							credencial,
							manager: registration,
						} = get(tenant);
						const { permissions, execute } = toolsFor(
							agent,
							{ repo, tenant, uso },
							query,
							{ credencial, send, manager: registration, uploads },
						);
						const body = internal ? await req.json() : null;
						if (internal && body?.name !== undefined)
							return json(
								await execute(z.string().max(48).parse(body.name), body.args),
							);
						await uso.consumir(
							"http",
							agent.id,
							uso.resumo().limites.agente + 30,
							agent.ownerId ?? tenant,
						);
						await common.consumir("mcp", "global", 600);
						if (internal) return json(permissions);
						const { mcp } = await import("../mcp");
						return await mcp(req, permissions, execute);
					}
					const preferred = req.headers.get("X-MailBridge-Language");
					const language =
						preferred === "en" || preferred === "es-ES" ? preferred : "pt-BR";
					const path = url.pathname.replace(/^\/api\//, "/");
					const browser =
						req.method === "POST" &&
						req.headers.get("x-mailbridge") === "panel" &&
						url.pathname.startsWith("/api/");
					if (path === "/login" && req.method === "POST")
						return await panel.login(await req.json(), browser, req);
					if (browser && path === "/cadastro")
						return await panel.register(
							await req.json(),
							server?.requestIP(req)?.address ?? "local",
							language,
						);
					if (browser && path === "/token") {
						await common.consumir(
							"token",
							server?.requestIP(req)?.address ?? "local",
							15,
						);
						return await panel.exchange(bearer);
					}
					if (browser && path === "/sessao") return await panel.restore(req);
					const credential = browser ? panelCookie(req) : bearer;
					const owner = credential
						? await panel.identify(credential)
						: undefined;
					if (browser && path === "/oauth/finish")
						return await finishMailbox(
							req,
							oauth,
							panel,
							get,
							credential,
							owner,
						);
					if (browser && !owner) return withCookie(json({}, 401));
					if (!owner) return await negar();
					const actor = owner.user?.id ?? owner.id;
					const ctx = get(owner.id);
					await ctx.uso.consumir("admin", "painel", 120, actor);
					if (
						req.method === "POST" &&
						url.pathname.startsWith("/api/") &&
						(path === "/attachments/upload" || path === "/attachments/download")
					) {
						const box = z.string().min(1).parse(req.headers.get("x-mailbox"));
						const account = (await repo.read(owner.id)).contas.find(
							(c) => c.id === box && (c.ownerId ?? owner.id) === actor,
						);
						if (!account) return json({}, 404);
						const scope = scopeFor(owner.id, actor, box);
						if (path === "/attachments/upload") {
							const name = decodeURIComponent(
								req.headers.get("x-filename") ?? "",
							);
							return json(
								await stage(
									repo.attachments,
									scope,
									name,
									req.headers.get("content-type") ?? "application/octet-stream",
									Buffer.from(await req.arrayBuffer()),
								),
							);
						}
						const { content, info } = await lookup(
							repo.attachments,
							scope,
							req.headers.get("x-attachment-id") ?? "",
						);
						let offset = 0;
						return new Response(
							new ReadableStream({
								pull(controller) {
									if (offset >= content.length) return controller.close();
									controller.enqueue(content.subarray(offset, offset + 65536));
									offset += 65536;
								},
							}),
							{
								headers: {
									"Content-Type": "application/octet-stream",
									"X-Content-Type-Options": "nosniff",
									"Cache-Control": "private, no-store",
									"Content-Length": String(info.size),
									"Content-Disposition":
										"attachment; filename*=UTF-8''" +
										encodeURIComponent(info.filename),
								},
							},
						);
					}
					if (path === "/oauth") {
						if (!browser) return json({}, 403);
						const { provider, email } = z
							.strictObject({
								provider: z.enum(["google", "microsoft"]),
								email: z.email().max(254),
							})
							.parse(await req.json());
						return json({
							url: oauth.iniciar(
								provider,
								email,
								mailboxSession(owner, credential!),
								undefined,
								language,
							),
						});
					}
					if (browser && path.startsWith("/platform/"))
						return await platform.route(path, await req.json(), {
							tenant: owner.id,
							user: owner.user?.id,
							super: panel.identity(owner).role === "super",
						});
					if (browser && path.startsWith("/gerenciador/"))
						return await ctx.manager.route(
							path,
							await req.json(),
							actor,
							language,
							mailboxSession(owner, credential!),
						);

					if (req.method !== "POST") return json({}, 405);
					if (browser && path === "/oauth/preview")
						return await chat.consent(await req.json(), owner.id, issuer, true);
					if (browser && path === "/oauth/consent")
						return await chat.consent(
							await req.json(),
							owner.id,
							issuer,
							false,
							actor,
						);
					if (
						path.startsWith("/usuarios") ||
						path === "/senha" ||
						path === "/logout"
					) {
						const response = await panel.manage(
							owner,
							path,
							await req.json(),
							credential!,
							language,
						);
						return browser &&
							response.ok &&
							(path === "/logout" || path === "/senha")
							? withCookie(response)
							: response;
					}
					return await ctx.admin(
						path,
						await req.json(),
						owner.name,
						actor,
						language,
					);
				} catch (e) {
					if (e instanceof ConnectionFailure)
						return json({ erro: e.message, motivo: e.motivo }, 400);
					if (
						e instanceof z.ZodError &&
						["/api/conta", "/api/conta/editar"].includes(url.pathname)
					)
						return json(
							{ erro: "Confira os campos.", motivo: "configuracao" },
							400,
						);
					if (e instanceof Limite) {
						const details =
							internal || url.pathname === "/mcp"
								? limitFailure(e, undefined, "http").structuredContent
								: undefined;
						return Response.json(
							{
								erro: details?.suggestedAction ?? e.message,
								aguarde: e.segundos,
								...details,
							},
							{ status: 429, headers: { "Retry-After": String(e.segundos) } },
						);
					}
					return json(
						{
							erro:
								e instanceof z.ZodError
									? "Confira os campos."
									: "Operação falhou. Verifique conta, conexão e permissões.",
						},
						400,
					);
				}
			},
			{ parse: "none" },
		);
	return { api, monitor, deliver: () => platform.deliver() };
}

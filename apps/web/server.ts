// Local preview. The production split image uses Nginx (see nginx.conf).
import { webHeaders, webResource } from "./routes";
import { pluginDownload } from "./docs-path";
// Compatibility routes for clients using pre-split URLs.
const legacy = new Set([
	"/estado",
	"/conta",
	"/teste",
	"/agente",
	"/remover",
	"/decidir",
]);
const origin = new URL(process.env.PUBLIC_ORIGIN!);
const backend = new URL(process.env.API_URL!);
Bun.serve({
	port: Number(process.env.PORT || 3000),
	hostname: "0.0.0.0",
	maxRequestBodySize: 65536,
	idleTimeout: 90,
	async fetch(req) {
		const url = new URL(req.url);
		if (url.pathname === "/healthz") return new Response("ok");
		if (url.host !== origin.host) return new Response(null, { status: 403 });
		if (url.pathname === "/oauth/callback" && req.method === "GET") {
			return fetch(new URL("/oauth/callback" + url.search, backend), {
				headers: {
					host: origin.host,
					"accept-language": req.headers.get("accept-language") ?? "",
				},
				redirect: "manual",
			});
		}
		if (
			legacy.has(url.pathname) ||
			url.pathname.startsWith("/.well-known/oauth-")
		) {
			const headers = new Headers();
			for (const name of ["origin", "authorization", "content-type"]) {
				const value = req.headers.get(name);
				if (value) headers.set(name, value);
			}
			headers.set("host", origin.host);
			return fetch(new URL(url.pathname + url.search, backend), {
				method: req.method,
				headers,
				redirect: "manual",
				body: req.body,
			});
		}
		const resource = webResource(url.pathname);
		const deny = (status: number) =>
			new Response(null, {
				status,
				headers: { ...webHeaders, "Cache-Control": "private, no-store" },
			});
		if (!resource || !["GET", "HEAD"].includes(req.method)) return deny(404);
		if (resource.access !== "public") {
			let status: number;
			try {
				status = (
					await fetch(
						new URL("/internal/frontend/" + resource.access, backend),
						{
							headers: { cookie: req.headers.get("cookie") ?? "" },
							redirect: "manual",
							signal: AbortSignal.timeout(5000),
						},
					)
				).status;
			} catch {
				return deny(503);
			}
			if (status === 401 && resource.login) {
				const target = new URL(resource.login, url);
				for (const key of ["mcp", "lang"]) {
					const value = url.searchParams.get(key);
					if (value) target.searchParams.set(key, value);
				}
				return new Response(null, {
					status: 302,
					headers: {
						...webHeaders,
						"Cache-Control": "no-store",
						Location: target.pathname + target.search,
					},
				});
			}
			if (status !== 204)
				return deny([401, 403].includes(status) ? status : 503);
		}
		if (resource.file === "/mailbridge-plugin.zip")
			return pluginDownload("dist");
		const file = Bun.file("dist" + resource.file);
		if (!(await file.exists())) return deny(404);
		return new Response(file, {
			headers: {
				...webHeaders,
				"Cache-Control":
					resource.access === "public" ? "no-cache" : "private, no-store",
			},
		});
	},
});
export {};

import { docsPath, pluginDownload } from "./docs-path";
// Compatibility routes for clients using pre-split URLs.
const legacy = new Set([
	"/estado",
	"/oauth",
	"/oauth/callback",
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
		const doc = docsPath(url.pathname);
		if (
			!["GET", "HEAD"].includes(req.method) ||
			!(
				doc ||
				url.pathname === "/" ||
				/^\/assets\/[\w.-]+\.(css|js)$/.test(url.pathname)
			)
		)
			return new Response(null, { status: 404 });
		if (doc === "/mailbridge-plugin.zip") return pluginDownload("dist");
		const file = Bun.file(
			"dist" + (doc ?? (url.pathname === "/" ? "/index.html" : url.pathname)),
		);
		if (!(await file.exists())) return new Response(null, { status: 404 });
		return new Response(file, {
			headers: {
				"cache-control":
					doc || url.pathname === "/"
						? "no-cache"
						: "public,max-age=31536000,immutable",
				"content-security-policy":
					"default-src 'self'; object-src 'none'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
			},
		});
	},
});
export {};

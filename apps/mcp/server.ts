import {
	acceptsOrigin,
	challenge,
	publicOrigin,
} from "../../packages/core/origin";
import { capabilities } from "../../packages/core/tools";
import { mcp } from "./index";
export function gateway(apiUrl: string) {
	const backend = new URL("/internal/agent", apiUrl);
	return async function handle(req: Request) {
		const url = new URL(req.url);
		if (url.pathname === "/healthz") return new Response("ok");
		if (url.pathname !== "/mcp") return new Response(null, { status: 404 });
		if (!acceptsOrigin(url, req.headers.get("origin")))
			return new Response(null, { status: 403 });
		const call = (body: unknown) =>
			fetch(backend, {
				method: "POST",
				redirect: "error",
				headers: {
					"content-type": "application/json",
					authorization: req.headers.get("authorization") ?? "",
				},
				body: JSON.stringify(body),
				signal: AbortSignal.timeout(85000),
			});
		try {
			const auth = await call({});
			if (auth.status === 429 && auth.headers.has("retry-after"))
				return new Response(auth.body, {
					status: 429,
					headers: {
						"Content-Type": "application/json",
						"Retry-After": auth.headers.get("retry-after")!,
					},
				});
			if (!auth.ok)
				return new Response(null, {
					status: auth.status,
					headers:
						auth.status === 401
							? { "WWW-Authenticate": challenge(publicOrigin ?? url.origin) }
							: {},
				});
			return await mcp(
				req,
				capabilities.parse(await auth.json()),
				async (name, args) => {
					const result = await call({ name, args });
					if (!result.ok) throw Error("Acesso recusado ou API indisponível");
					return result.json();
				},
			);
		} catch {
			return new Response(null, { status: 503 });
		}
	};
}
if (import.meta.main) {
	if (!process.env.API_URL || !process.env.PUBLIC_ORIGIN)
		throw Error("Configure API_URL e PUBLIC_ORIGIN");
	Bun.serve({
		hostname: "0.0.0.0",
		port: Number(process.env.PORT || 3000),
		maxRequestBodySize: 65536,
		idleTimeout: 90,
		fetch: gateway(process.env.API_URL),
	});
}

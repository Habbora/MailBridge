import { t, locale } from "./i18n";
export const providers = { google: "Google", apple: "Apple", github: "GitHub" };
export type Provider = keyof typeof providers;
export type Options = {
	habilitado: boolean;
	smtp: boolean;
	local: boolean;
	provedores: Provider[];
};
export function authOptions(): Promise<Options> {
	return authRequest("opcoes");
}
export async function authRequest(path: string, body?: object) {
	const response = await fetch("/api/auth/" + path, {
		method: body ? "POST" : "GET",
		headers: {
			"X-MailBridge": "panel",
			"X-MailBridge-Language": locale,
			...(body ? { "Content-Type": "application/json" } : {}),
		},
		body: body ? JSON.stringify(body) : undefined,
		cache: "no-store",
	});
	const data = await response.json().catch(() => null);
	if (!response.ok)
		throw Error(
			(data?.erro && t(data.erro)) ||
				(response.status === 401
					? t("A sessão expirou. Entre de novo.")
					: t("Não foi possível concluir a solicitação. Tente novamente.")),
		);
	return data;
}
export async function passkeyClient() {
	const [{ createAuthClient }, { passkeyClient }] = await Promise.all([
		import("better-auth/client"),
		import("@better-auth/passkey/client"),
	]);
	return createAuthClient({
		baseURL: location.origin,
		plugins: [passkeyClient()],
	});
}
const redirectKey = "mb:retorno";
export function rememberTarget() {
	const search = new URLSearchParams(location.search);
	if (search.has("next") || search.has("mcp") || search.has("conectar")) {
		sessionStorage.setItem(
			redirectKey,
			JSON.stringify({
				url: location.pathname + location.search + location.hash,
				expires: Date.now() + 900000,
			}),
		);
	} else sessionStorage.removeItem(redirectKey);
}
export function restoreAuthTarget() {
	const search = new URLSearchParams(location.search);
	if (location.pathname !== "/app" || !search.has("retorno")) return;
	let target = new URL("/app", location.origin);
	try {
		const item = JSON.parse(sessionStorage.getItem(redirectKey) || "null");
		sessionStorage.removeItem(redirectKey);
		if (item?.expires > Date.now()) {
			const url = new URL(item.url, location.origin);
			if (
				url.origin === location.origin &&
				((url.pathname === "/app" && url.searchParams.has("next")) ||
					((url.pathname === "/" || url.pathname === "/app") &&
						(url.searchParams.has("mcp") || url.searchParams.has("conectar"))))
			)
				target = url;
		}
	} catch {}
	if (search.has("error") || search.has("erro"))
		target.searchParams.set("erro", "1");
	history.replaceState(null, "", target);
}
export async function social(provider: Provider, link = false) {
	rememberTarget();
	const { url } = await authRequest(link ? "link-social" : "sign-in/social", {
		provider,
	});
	if (typeof url !== "string" || !url.startsWith("https://"))
		throw Error(t("Provedor indisponível."));
	location.assign(url);
}

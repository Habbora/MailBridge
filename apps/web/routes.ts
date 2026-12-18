import { docsPath } from "./docs-path.ts";
export const panelPaths = [
	"/app/accounts",
	"/app/agents",
	"/app/approvals",
	"/app/history",
	"/app/usage",
	"/app/profile",
	"/app/alerts",
] as const;

export function pathsFor(role: string): string[] {
	const paths: string[] = [...panelPaths];
	if (role === "admin" || role === "super") paths[5] = "/app/users";
	if (role === "super") paths[4] = "/app/platform";
	return paths;
}

export const webHeaders: Record<string, string> = {
	"Content-Security-Policy":
		"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "DENY",
	"Referrer-Policy": "no-referrer",
	"Permissions-Policy":
		"camera=(), microphone=(), geolocation=(), payment=(), usb=()",
	"Cross-Origin-Resource-Policy": "same-origin",
};
export type Access = "public" | "session" | "admin" | "super";
export const panelRoutes = new Map<string, Access>([
	...[...panelPaths, "/app/conectar"].map((path) => [path, "session"] as const),
	["/app/users", "admin"],
	["/app/platform", "super"],
]);
export const assetLevels = {
	assets: "public",
	private: "session",
	admin: "admin",
	super: "super",
} as const;
export function webResource(
	path: string,
): { file: string; access: Access; login?: string } | undefined {
	if (path === "/") return { file: "/index.html", access: "public" };
	if (path === "/app") return { file: "/login.html", access: "public" };
	const doc = docsPath(path);
	if (doc) return { file: doc, access: "public" };
	const access = panelRoutes.get(path);
	if (access)
		return { file: "/panel.html", access, login: "/app?next=" + path.slice(5) };
	const match = /^\/(assets|private|admin|super)\/[\w-]+\.(css|js)$/.exec(path);
	if (match)
		return {
			file: path,
			access: assetLevels[match[1] as keyof typeof assetLevels],
		};
}

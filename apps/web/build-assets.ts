import type { Plugin } from "vite";
import { fileURLToPath } from "node:url";
import { webResource } from "./routes.ts";

// Only the following local sources may be copied into a public script.
// Most dependencies live in node_modules and are shared across entry points.
const root = fileURLToPath(new URL("./", import.meta.url)).replaceAll(
	"\\",
	"/",
);
const publicSource = new Set([
	"main.tsx",
	"index.html",
	"login.tsx",
	"login.html",
	"mount.tsx",
	"App.tsx",
	"AuthLogin.tsx",
	"AuthClient.ts",
	"Landing.tsx",
	"PublicPlans.tsx",
	"plan-format.ts",
	"Logo.tsx",
	"Language.tsx",
	"i18n.ts",
	"locales/landing.ts",
	"locales/public.ts",
	"lib/api.ts",
	"lib/utils.ts",
	"components/ui/button.tsx",
	"style.css",
	"landing.css",
]);
function folderOf(ids: readonly string[]) {
	let dir = "assets";
	for (const raw of ids) {
		const id = raw.replaceAll("\\", "/").split("?")[0];
		if (id.includes("/packages/core/") && !id.includes("/node_modules/"))
			dir = "private";
		if (!id.startsWith(root) || id.includes("/node_modules/")) continue;
		const relative = id.slice(root.length);
		if (relative === "AdminUsers.tsx") return "admin";
		if (relative === "SuperAdmin.tsx") return "super";
		if (!publicSource.has(relative)) dir = "private";
	}
	return dir;
}
export function outputScript(chunk: { moduleIds: readonly string[] }) {
	return folderOf(chunk.moduleIds) + "/[name]-[hash].js";
}
export function validateAssets(): Plugin {
	return {
		name: "mailbridge-asset-boundaries",
		enforce: "post",
		generateBundle(_, bundle) {
			const groups = new Set<string>();
			for (const [file, item] of Object.entries(bundle)) {
				if (item.type !== "chunk") continue;
				const expected = folderOf(item.moduleIds);
				groups.add(expected);
				if (!file.startsWith(expected + "/") || !webResource("/" + file))
					this.error("Incorrect access path for " + file);
				for (const dep of [
					...item.imports,
					...(expected === "assets" ? item.dynamicImports : []),
				]) {
					const target = webResource("/" + dep);
					if (!target) this.error("Unknown dependency " + dep);
					if (
						target.access === "public" ||
						target.access === webResource("/" + file)?.access ||
						(target.access === "session" && expected !== "assets")
					)
						continue;
					this.error(
						"Permission boundary crossed: " + file + " imports " + dep,
					);
				}
			}
			for (const path of ["assets", "private", "admin", "super"])
				if (!groups.has(path)) this.error("Missing asset group " + path);
			for (const page of ["index.html", "login.html"]) {
				const html = bundle[page];
				if (
					html?.type !== "asset" ||
					/\/(?:private|admin|super)\//.test(String(html.source))
				)
					this.error("Check entry " + page);
			}
		},
	};
}

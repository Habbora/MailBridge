import { outputScript, validateAssets } from "./build-assets.ts";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { zipSync } from "fflate";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { pages } from "./docs/pages.ts";
import { docsPath } from "./docs-path.ts";
// Package only the plugin files, independent of local line endings and mtimes.
const source = new URL("../../mailbridge/", import.meta.url);
const files = Object.fromEntries(
	[
		"plugin.json",
		"mcp.json",
		"assets/mail.svg",
		"skills/consultar-email/SKILL.md",
	].map((path) => [
		path,
		Buffer.from(
			readFileSync(new URL(path, source), "utf8").replaceAll("\r\n", "\n"),
		),
	]),
);
const server = JSON.parse(files["mcp.json"].toString()).mcpServers.mailbridge;
const { version, description } = JSON.parse(files["plugin.json"].toString());
if (
	typeof version !== "string" ||
	!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version)
)
	throw Error("Versão inválida no plugin.json do ZIP");
const archive = new URL("./public/mailbridge-plugin.zip", import.meta.url);
const zip = zipSync(files, { level: 9, mtime: new Date(1980, 0, 1) });
if (!existsSync(archive) || !readFileSync(archive).equals(zip))
	writeFileSync(archive, zip);
export default defineConfig({
	define: {
		__PLUGIN_VERSION__: JSON.stringify(version),
		__PLUGIN_DESCRIPTION__: JSON.stringify(description),
		__PLUGIN_URL__: JSON.stringify(server.url),
	},
	root: "apps/web",
	build: {
		sourcemap: false,
		rolldownOptions: {
			input: Object.fromEntries(
				["index", "login", "panel"].map((page) => [
					page,
					fileURLToPath(new URL("./" + page + ".html", import.meta.url)),
				]),
			),
			output: { entryFileNames: outputScript, chunkFileNames: outputScript },
		},
	},
	plugins: [
		react(),
		tailwindcss(),
		validateAssets(),
		{
			name: "mailbridge-docs",
			generateBundle() {
				this.emitFile({
					type: "asset",
					fileName: "plugin-version.txt",
					source: version,
				});
				for (const [fileName, source] of Object.entries(pages))
					this.emitFile({ type: "asset", fileName, source });
			},
			configureServer(server) {
				server.middlewares.use((req, res, next) => {
					const path = docsPath((req.url ?? "").split("?")[0]);
					if (path === "/plugin-version.txt") {
						res.setHeader("Content-Type", "text/plain");
						res.end(version);
						return;
					}
					const content = path && pages[path.slice(1)];
					if (!content) return next();
					res.setHeader(
						"Content-Type",
						(path.endsWith(".txt")
							? "text/plain"
							: path.endsWith(".js")
								? "text/javascript"
								: path.endsWith(".json")
									? "application/json"
									: "text/html") + "; charset=utf-8",
					);
					res.end(content);
				});
			},
		},
	],
});

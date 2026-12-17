import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { pages } from "./docs/pages.ts";
import { docsPath } from "./docs-path.ts";
const zip = readFileSync(
	new URL("./public/mailbridge-plugin.zip", import.meta.url),
);
const files = unzipSync(zip, {
	filter: (entry) => ["plugin.json", "mcp.json"].includes(entry.name),
});
const manifest = files["plugin.json"];
const server = JSON.parse(strFromU8(files["mcp.json"])).mcpServers.mailbridge;
const { version } = JSON.parse(strFromU8(manifest));
if (
	typeof version !== "string" ||
	!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version)
)
	throw Error("Versão inválida no plugin.json do ZIP");
export default defineConfig({
	define: {
		__PLUGIN_VERSION__: JSON.stringify(version),
		__CHATGPT_CLIENT__: JSON.stringify(
			server.extensions["com.openai"].auth.client.clientId,
		),
		__PLUGIN_URL__: JSON.stringify(server.url),
	},
	root: "apps/web",
	plugins: [
		react(),
		tailwindcss(),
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
					const content = path && pages[path.slice(1)];
					if (!content) return next();
					res.setHeader(
						"Content-Type",
						(path.endsWith(".txt")
							? "text/plain"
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

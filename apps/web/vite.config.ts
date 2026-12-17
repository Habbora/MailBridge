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
const manifest = unzipSync(zip, {
	filter: (entry) => entry.name === "plugin.json",
})["plugin.json"];
const { version } = JSON.parse(strFromU8(manifest));
if (
	typeof version !== "string" ||
	!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version)
)
	throw Error("Versão inválida no plugin.json do ZIP");
export default defineConfig({
	define: { __PLUGIN_VERSION__: JSON.stringify(version) },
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

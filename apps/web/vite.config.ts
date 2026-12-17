import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { pages } from "./docs/pages.ts";
import { docsPath } from "./docs-path.ts";
export default defineConfig({
	root: "apps/web",
	plugins: [
		react(),
		tailwindcss(),
		{
			name: "mailbridge-docs",
			generateBundle() {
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

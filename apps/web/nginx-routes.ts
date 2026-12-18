import { readdirSync } from "node:fs";
import { panelRoutes, webResource, webHeaders } from "./routes";

// This file runs during image build. Only the resulting allowlist and the
// compiled application go into Nginx. Never fall back to a catch-all SPA.
export function nginxLocations(files: string[]) {
	const available = new Set(files);
	const paths = new Set(["/", "/app", ...panelRoutes.keys()]);
	for (const file of files) {
		if (/^\/docs\/(?:[a-z]+\/)*index\.html$/.test(file)) {
			const path = file.slice(0, -"/index.html".length);
			paths.add(path);
			paths.add(path + "/");
		} else if (webResource(file)) paths.add(file);
	}
	const lines = Object.entries(webHeaders).map(
		([name, value]) => "add_header " + name + ' "' + value + '" always;',
	);
	for (const level of ["session", "admin", "super"]) {
		lines.push(
			"location = /_check/" + level + " {",
			"  include /etc/nginx/nginx-auth.conf;",
			"  proxy_pass http://mailbridge_api/internal/frontend/" + level + ";",
			"}",
		);
	}
	for (const path of paths) {
		const resource = webResource(path);
		if (
			!resource ||
			!available.has(resource.file) ||
			!/^\/[\w./-]*$/.test(path)
		)
			throw Error("Unknown web resource: " + path);
		lines.push("location = " + path + " {", "  limit_except GET { deny all; }");
		if (resource.access !== "public")
			lines.push("  auth_request /_check/" + resource.access + ";");
		const target = "@login_" + path.slice(5);
		if (resource.login) lines.push("  error_page 401 = " + target + ";");
		lines.push("  try_files " + resource.file + " =404;", "}");
		if (resource.login)
			lines.push(
				"location " +
					target +
					" { return 302 " +
					resource.login +
					"$language$consent; }",
			);
	}
	return lines.join("\n");
}
if (import.meta.main) {
	const files = readdirSync("apps/web/dist", {
		recursive: true,
		withFileTypes: true,
	})
		.filter((f) => f.isFile())
		.map(
			(f) =>
				(f.parentPath + "/" + f.name)
					.replaceAll("\\", "/")
					.split("apps/web/dist")
					.at(-1)!,
		);
	console.log(nginxLocations(files));
}

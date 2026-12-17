export async function pluginDownload(root: string) {
	const version = await Bun.file(root + "/plugin-version.txt").text();
	return new Response(Bun.file(root + "/mailbridge-plugin.zip"), {
		headers: {
			"Content-Disposition": `attachment; filename="mailbridge-plugin-v${version}.zip"`,
			"Content-Type": "application/zip",
			"Cache-Control": "no-cache",
		},
	});
}
export function docsPath(path: string) {
	if (path === "/mailbridge-plugin.zip") return path;
	if (/^\/docs(?:\/(?:mcp|api))?\/?$/.test(path))
		return path.replace(/\/$/, "") + "/index.html";
	if (["/llms.txt", "/docs/tools.json", "/docs/ui.js"].includes(path))
		return path;
}

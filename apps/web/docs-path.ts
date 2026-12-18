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
	if (
		[
			"/mailbridge-plugin.zip",
			"/mailbridge.png",
			"/plugin-version.txt",
		].includes(path)
	)
		return path;
	if (/^\/docs(?:\/(?:en|es))?(?:\/(?:mcp|api))?\/?$/.test(path))
		return path.replace(/\/$/, "") + "/index.html";
	if (
		["/llms.txt", "/docs/tools.json", "/docs/ui.js", "/docs/guide.js"].includes(
			path,
		)
	)
		return path;
}

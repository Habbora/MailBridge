export function docsPath(path: string) {
	if (path === "/mailbridge-plugin.zip") return path;
	if (/^\/docs(?:\/(?:mcp|api))?\/?$/.test(path))
		return path.replace(/\/$/, "") + "/index.html";
	if (["/llms.txt", "/docs/tools.json", "/docs/ui.js"].includes(path))
		return path;
}

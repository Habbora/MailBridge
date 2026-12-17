export function docsPath(path: string) {
	if (/^\/docs(?:\/(?:mcp|api))?\/?$/.test(path))
		return path.replace(/\/$/, "") + "/index.html";
	if (["/llms.txt", "/docs/tools.json", "/docs/ui.js"].includes(path))
		return path;
}

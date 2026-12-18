import type { ListResponse } from "imapflow";
export const trashAlias = "Lixeira";
export const reservedPath = (path: string) =>
	/mbvault-/i.test(path.normalize("NFKC"));
export function trashPath(path: string, assigned?: string) {
	return (
		path === assigned ||
		/(^|[./\\])(?:trash|lixeira|deleted messages|deleted items|itens excluídos|papelera)(?:$|[./\\])/iu.test(
			path,
		)
	);
}
export function hiddenTrash(list: ListResponse[], assigned?: string) {
	return list
		.filter(
			(row) =>
				reservedPath(row.path) ||
				trashPath(row.path, assigned) ||
				row.specialUse?.toLowerCase() === "\\trash" ||
				[...(row.flags ?? [])].some((f) => f.toLowerCase() === "\\trash"),
		)
		.map((row) => row.path);
}
export function visibleFolders(list: ListResponse[], assigned?: string) {
	const hidden = hiddenTrash(list, assigned);
	return list.filter(
		(row) =>
			!hidden.some(
				(path) =>
					row.path === path ||
					(row.delimiter && row.path.startsWith(path + row.delimiter)),
			),
	);
}
export function physicalPath(prefix: string | undefined, key: string) {
	if (!/^MBVault-[a-f0-9]{32}$/.test(key)) throw Error();
	return (prefix ?? "") + key;
}

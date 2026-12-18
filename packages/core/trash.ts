import type { ListResponse } from "imapflow";
import { resolveFolderRoles } from "./folder-roles";

export const trashAlias = "Lixeira";
export const reservedPath = (path: string) =>
	/mbvault-/i.test(path.normalize("NFKC"));

// These comparisons can only deny access. IMAP operations always use the
// original, exact path from LIST, never a normalized or guessed folder.
function pathKey(path: string, delimiter?: string) {
	return (delimiter ? path.split(delimiter).join("/") : path)
		.normalize("NFKC")
		.toLowerCase()
		.replace(/[.\\]/g, "/")
		.replace(/\s+/g, " ")
		.trim();
}
const alias =
	/(^|\/) *(?:trash|(?:recycle )?bin|deleted(?: messages| items| mail)?|lixeira|lixo|reciclagem|(?:(?:itens|mensagens) )?(?:exclu[ií]d[oa]s|apagad[oa]s|eliminad[oa]s)|papelera|papeleira|papierkorb|corbeille|cestino) *(?:$|\/)/u;

export function trashPath(path: string, assigned?: string, delimiter?: string) {
	const key = pathKey(path, delimiter);
	const root = assigned && pathKey(assigned, delimiter);
	return (
		alias.test(key) || (!!root && (key === root || key.startsWith(root + "/")))
	);
}
export function hiddenTrash(list: ListResponse[], assigned?: string) {
	// A child of a special-use mailbox need not carry the parent's flags.
	const roots = new Set<string>();
	const fallback = list.find((row) => row.delimiter)?.delimiter;
	for (const row of list) {
		if (
			row.specialUse?.toLowerCase() === "\\trash" ||
			[...(row.flags ?? [])].some((f) => f.toLowerCase() === "\\trash")
		)
			roots.add(pathKey(row.path, row.delimiter ?? fallback));
	}
	const hidden = new Set<string>();
	for (const { path, delimiter = fallback } of list) {
		if (reservedPath(path) || trashPath(path, assigned, delimiter)) {
			hidden.add(path);
			continue;
		}
		let key = pathKey(path, delimiter);
		while (key) {
			if (roots.has(key)) {
				hidden.add(path);
				break;
			}
			const split = key.lastIndexOf("/");
			if (split < 0) break;
			key = key.slice(0, split);
		}
	}
	return hidden;
}
export function visibleFolders(list: ListResponse[], assigned?: string) {
	const hidden = hiddenTrash(list, assigned);
	return list.filter((row) => !hidden.has(row.path));
}

export function storageState(list: ListResponse[], path: string) {
	const rows = list.filter((row) => row.path === path);
	if (!rows.length) return "missing";
	const { folders } = resolveFolderRoles(rows);
	if (
		rows.length !== 1 ||
		rows[0].specialUse ||
		!folders.has(path) ||
		folders.get(path)
	)
		return "invalid";
	return "ready";
}
export function physicalPath(prefix: string | undefined, key: string) {
	if (!/^MBVault-[a-f0-9]{32}$/.test(key)) throw Error();
	return (prefix ?? "") + key;
}

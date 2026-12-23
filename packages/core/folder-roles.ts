import type { ListResponse } from "imapflow";
import type { FolderRoles } from "./models";
import { folderName } from "./tools";

const specialFlag =
	/^\\(Inbox|All|Archive|Drafts|Flagged|Important|Junk|Sent|Trash)$/i;

export function declaredRoles(entry: ListResponse) {
	const roles = [...(entry.flags ?? [])].filter((f) => specialFlag.test(f));
	// ImapFlow also guesses specialUse from localized folder names.
	if (entry.specialUseSource === "extension" && entry.specialUse)
		roles.unshift(entry.specialUse);
	return roles;
}

export function resolveFolderRoles(
	list: ListResponse[],
	assigned?: FolderRoles,
) {
	const folders = new Map<string, string | undefined>();
	const declared = new Map<string, Set<string>>();
	let conflict = false;
	// Check the full LIST before filtering it to the agent's allowed paths.
	for (const entry of list) {
		const flags = [...(entry.flags ?? [])];
		const roles = declaredRoles(entry);
		for (const role of roles) {
			const key = role.toLowerCase();
			const paths = declared.get(key) ?? new Set<string>();
			paths.add(entry.path);
			declared.set(key, paths);
		}
		if (
			entry.listed === false ||
			!folderName.safeParse(entry.path).success ||
			flags.some((f) => /^\\(Noselect|NonExistent)$/i.test(f))
		)
			continue;
		const current = folders.get(entry.path);
		if (current) roles.unshift(current);
		const distinct = new Set(roles.map((role) => role.toLowerCase()));
		if (
			distinct.size > 1 &&
			(distinct.has("\\drafts") || distinct.has("\\trash"))
		)
			conflict = true;
		folders.set(entry.path, roles[0]);
	}
	if (!assigned) return { folders, conflict };
	const { rascunhos, lixeira } = assigned;
	if (rascunhos !== undefined && rascunhos === lixeira)
		return { folders, conflict: true };
	for (const [path, role] of [
		[rascunhos, "\\Drafts"],
		[lixeira, "\\Trash"],
	] as const) {
		if (path === undefined) continue;
		const current = folders.get(path);
		const paths = declared.get(role.toLowerCase());
		if (
			!folders.has(path) ||
			path.toUpperCase() === "INBOX" ||
			(current && current.toLowerCase() !== role.toLowerCase()) ||
			(paths && (paths.size !== 1 || !paths.has(path)))
		) {
			conflict = true;
			continue;
		}
		folders.set(path, role);
	}
	return { folders, conflict };
}

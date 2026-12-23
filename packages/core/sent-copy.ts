import type { ImapFlow, ListResponse } from "imapflow";
import { declaredRoles, resolveFolderRoles } from "./folder-roles";
import { imapClient } from "./mail";
import type { SentCopy } from "./models";
import { hiddenTrash } from "./trash";

// Never guess from a nested folder's last component, e.g. Archive/Sent.
const sentName =
	/^(?:INBOX[./])?(?:sent(?: mail| items| messages)?|enviad[oa]s|itens enviados|mensagens enviadas|elementos enviados|mensajes enviados|correo enviado)$/i;

export function sentFolder(list: ListResponse[], prefix = "") {
	const declared = list.filter((entry) =>
		declaredRoles(entry).some((role) => role.toLowerCase() === "\\sent"),
	);
	const candidates = declared.length
		? declared
		: list.filter(
				({ path }) =>
					path.startsWith(prefix) && sentName.test(path.slice(prefix.length)),
			);
	if (candidates.length !== 1) return;
	const [entry] = candidates;
	const { path } = entry;
	if (
		!path.startsWith(prefix) ||
		path.toUpperCase() === "INBOX" ||
		list.some((item) => item !== entry && item.path === path) ||
		!resolveFolderRoles([entry]).folders.has(path) ||
		declaredRoles(entry).some((role) => role.toLowerCase() !== "\\sent") ||
		hiddenTrash(list).has(path)
	)
		return;
	return path;
}

// These submission services normally file their own copies. Their IMAP
// indexes can lag behind SMTP acceptance, so a miss is not grounds to append.
const autoFiling = new Set([
	"smtp.gmail.com",
	"smtp.googlemail.com",
	"smtp.office365.com",
]);

export async function saveSentCopy(
	account: Parameters<typeof imapClient>[0] & { smtp: string },
	raw: Buffer | (() => Promise<Buffer>),
	messageId: string,
	timeoutMs = 15_000,
): Promise<SentCopy> {
	let client: ImapFlow | undefined;
	let timer: ReturnType<typeof setTimeout>;
	let expired = false;
	// Bound the whole post-send step, including DNS and a stalled APPEND.
	const deadline = new Promise<SentCopy>((resolve) => {
		timer = setTimeout(() => {
			expired = true;
			resolve("unconfirmed");
		}, timeoutMs);
	});
	async function save(): Promise<SentCopy> {
		client = await imapClient(account);
		if (expired) {
			client.close();
			return "unconfirmed";
		}
		await client.connect();
		// Use the same LIST as the folder picker. In listOnly mode ImapFlow
		// can omit RETURN (SPECIAL-USE) and skip resolving the server's roles.
		const path = sentFolder(await client.list(), client.namespace?.prefix);
		// A server's LIST can also include other users' shared folders.
		if (
			!path ||
			[client.namespaces?.other, client.namespaces?.shared].some(
				(group) => group && group.some(({ prefix }) => path.startsWith(prefix)),
			)
		)
			return "unconfirmed";
		const lock = await client.getMailboxLock(path, { readOnly: true });
		try {
			const box = client.mailbox;
			if (!box || box.path !== path || !box.readOnly) return "unconfirmed";
			const matches = await client.search(
				{ header: { "Message-ID": messageId } },
				{ uid: true },
			);
			if (!Array.isArray(matches)) return "unconfirmed";
			if (matches.length) return "existing";
			if (expired || autoFiling.has(account.smtp.toLowerCase()))
				return "unconfirmed";
			const data = typeof raw === "function" ? await raw() : raw;
			if (expired) return "unconfirmed";
			const copy = await client.append(path, data, ["\\Seen"]);
			if (
				!copy ||
				copy.destination !== path ||
				(copy.uidValidity && copy.uidValidity !== box.uidValidity)
			)
				return "unconfirmed";
			return "saved";
		} finally {
			lock.release();
		}
	}
	try {
		return await Promise.race([save(), deadline]);
	} finally {
		clearTimeout(timer!);
		client?.close();
	}
}

import type { ImapFlow } from "imapflow";

// Use the same rev2 rules as ImapFlow to avoid its COPY + EXPUNGE fallback.
export function imapCapabilities(client: ImapFlow) {
	const caps = client.capabilities;
	const rev2 =
		client.enabled?.has("IMAP4REV2") ||
		(caps?.has("IMAP4rev2") && !caps.has("IMAP4rev1"));
	return {
		moveNativo: !!(caps?.has("MOVE") || rev2),
		uidPlus: !!(caps?.has("UIDPLUS") || rev2),
		usoEspecial: !!caps?.has("SPECIAL-USE"),
	};
}

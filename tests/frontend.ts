import type { MailBackend } from "../apps/api/context";
import { fixture } from "./fixture";

let moved = false;
const createdFolders = new Map<string, string[]>();
const folders: MailBackend = async (box, op, args) => {
	if (op === "status") {
		const archive = args[3] === "Arquivo";
		return {
			total: moved === archive ? 2 : 0,
			uidValidity: archive ? "70" : "42",
			uidNext: 3,
		};
	}
	if (!box.id) throw Error("Caixa sem identificador");
	const created = createdFolders.get(box.id) ?? [];
	const paths = ["INBOX", "Arquivo", "Privado", "Drafts", "Trash", ...created];
	if (op === "listar_pastas")
		return { pastas: paths.map((pasta) => ({ pasta })) };
	const data = args[0] as {
		pasta: string;
		destino: string;
		uids: number[];
		confirmar: boolean;
		validar: () => Promise<void>;
	};
	if (op === "criar_pasta") {
		if (paths.includes(data.pasta)) throw Error("Pasta já existente");
		const preview = { conta: box.id, pasta: data.pasta };
		if (!data.confirmar) return preview;
		await data.validar();
		createdFolders.set(box.id, [...created, data.pasta]);
		return { ...preview, estado: "Pasta criada." };
	}
	if (op !== "mover_mensagens") throw Error("Operação inesperada");
	if (moved || data.pasta !== "INBOX" || data.destino !== "Arquivo")
		throw Error("Movimentação inesperada");
	const source = { conta: box.id, pasta: data.pasta, uidValidity: "42" };
	if (!data.confirmar)
		return {
			...source,
			destino: data.destino,
			destinoUidValidity: "70",
			mensagens: data.uids.map((uid) => ({
				...source,
				uid,
				assunto: "Recibo de teste " + uid,
				de: ["financeiro@example.com"],
			})),
		};
	await data.validar();
	moved = true;
	return {
		estado: "Mensagens movidas.",
		novosUids: data.uids.map((uid) => ({ uid, novoUid: uid + 10 })),
	};
};

const login: MailBackend = async (box, op) => {
	if (op !== "status") throw Error("Operação inesperada");
	if (
		box.host === "imap.fail.example.org" ||
		!["operador", "DOMINIO\\operador"].includes(box.usuario ?? "")
	)
		throw Object.assign(new Error("secret-marker"), {
			authenticationFailed: true,
		});
	return { total: 3, uidValidity: "42", uidNext: 4 };
};

const s = await fixture(
	process.env.TEST_IMAP_LOGIN === "1"
		? login
		: process.env.TEST_FOLDERS === "1"
			? folders
			: undefined,
);
console.log(JSON.stringify({ url: s.url.href, admin: s.admin }));

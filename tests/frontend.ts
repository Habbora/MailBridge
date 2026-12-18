import { fixture } from "./fixture";
import type { MailBackend } from "../apps/api/context";

let moved = false;
const folders: MailBackend = async (box, op, args) => {
	if (op === "status") {
		const archive = args[3] === "Arquivo";
		return {
			total: moved === archive ? 2 : 0,
			uidValidity: archive ? "70" : "42",
			uidNext: 3,
		};
	}
	if (op === "listar_pastas")
		return {
			pastas: ["INBOX", "Arquivo", "Privado", "Drafts", "Trash"].map(
				(pasta) => ({ pasta }),
			),
		};
	if (op !== "mover_mensagens") throw Error("Operação inesperada");
	const data = args[0] as {
		pasta: string;
		destino: string;
		uids: number[];
		confirmar: boolean;
		validar: () => Promise<void>;
	};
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

const s = await fixture(process.env.TEST_FOLDERS === "1" ? folders : undefined);
console.log(JSON.stringify({ url: s.url.href, admin: s.admin }));

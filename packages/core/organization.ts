import {
	hiddenTrash,
	visibleFolders,
	physicalPath,
	trashAlias,
	reservedPath,
	storageState,
	trashPath,
} from "./trash";
import type { FetchMessageObject, ImapFlow, ListResponse } from "imapflow";
import MailComposer from "nodemailer/lib/mail-composer";
import { z } from "zod";
import { address } from "./message";
import { imapCapabilities } from "./imap-capabilities";
import { resolveFolderRoles } from "./folder-roles";
import type { FolderRoles, ImapProposal } from "./models";
import type { McpProblemCode } from "./mcp-errors";
import { folderName, isChange, moveStates, recipient } from "./tools";

export class OrganizationError extends Error {
	constructor(
		message: string,
		public readonly code?: McpProblemCode,
	) {
		super(message);
	}
}
type Source = { conta: string; pasta: string; uidValidity: string };
export type OrganizationPreview = {
	conta: string;
	pasta: string;
	uidValidity?: string;
	destino?: string;
	destinoUidValidity?: string;
	mensagens?: (Source & { uid: number; de: string[]; assunto?: string })[];
	para?: string;
	assunto?: string;
};
type Result = OrganizationPreview & {
	estado?: string;
	parcial?: boolean;
	uid?: number;
	novosUids?: { uid: number; novoUid: number }[];
};
type Args = ImapProposal["dados"] & {
	getAttachments?: () =>
		| { filename: string; contentType: string; content: Buffer }[]
		| undefined;
	especiais?: FolderRoles;
	virtual?: string;
	de?: string;
	confirmar?: boolean;
	previa?: OrganizationPreview;
	validar?: () => Promise<boolean | void>;
};
const draft = z.object({
	...recipient,
	de: z.email(),
	texto: z
		.string()
		.max(16000)
		.refine((text) => !!text.trim()),
});
const ids = z.array(z.number().int().positive().max(4294967295)).min(1).max(50);

function check(
	ok: unknown,
	message: string,
	code?: McpProblemCode,
): asserts ok {
	if (!ok) throw new OrganizationError(message, code);
}
function path(client: ImapFlow, name?: string): asserts name is string {
	check(
		name && folderName.safeParse(name).success && name.trim(),
		"Informe a pasta exata.",
		"INVALID_FOLDER_PATH",
	);
	// ImapFlow normalizes INBOX and prepends the namespace if omitted.
	const prefix = client.namespace?.prefix;
	check(
		name === "INBOX" ||
			(name.toUpperCase() !== "INBOX" && (!prefix || name.startsWith(prefix))),
		"Use o caminho completo retornado por listar_pastas, incluindo o prefixo.",
		"INVALID_FOLDER_PATH",
	);
}
function flag(flags: Set<string> | undefined, value: string) {
	return (
		flags && [...flags].some((f) => f.toLowerCase() === value.toLowerCase())
	);
}
function newFolder(
	client: ImapFlow,
	list: ListResponse[],
	name: string,
	delimiter?: string | null,
) {
	check(
		!list.some((item) => item.path === name),
		"A pasta já existe.",
		"FOLDER_ALREADY_EXISTS",
	);
	// Some servers implicitly create every missing parent during CREATE.
	const prefix = client.namespace?.prefix ?? "";
	if (!delimiter) return;
	const parts = name.slice(prefix.length).split(delimiter);
	check(
		parts.every((part) => part.trim()),
		"Caminho de pasta inválido.",
		"INVALID_FOLDER_PATH",
	);
	let path = prefix;
	for (const part of parts.slice(0, -1)) {
		path += part;
		const parent = list.find((item) => item.path === path);
		check(
			parent &&
				parent.listed !== false &&
				!flag(parent.flags, "\\NonExistent") &&
				!flag(parent.flags, "\\Noinferiors"),
			"A pasta pai precisa existir e aceitar subpastas.",
			"INVALID_FOLDER_PATH",
		);
		path += delimiter;
	}
}
function nativeMove(client: ImapFlow, count: number) {
	// Without MOVE, ImapFlow emulates it with COPY, \Deleted and EXPUNGE.
	check(
		imapCapabilities(client).moveNativo,
		"O servidor precisa aceitar MOVE nativo.",
	);
	check(
		!client.messageLimit || count <= client.messageLimit,
		"O lote excede o limite IMAP do servidor. Divida em lotes menores.",
	);
}
function validity(value?: bigint) {
	check(value && value > 0n, "UIDVALIDITY não informado pelo servidor.");
	return String(value);
}
async function destination(client: ImapFlow, name: string) {
	const status = await client.status(name, { uidValidity: true });
	check(
		status && status.path === name,
		"Não foi possível verificar a pasta de destino.",
	);
	return validity(status.uidValidity);
}
function editable(message: FetchMessageObject) {
	const { bodyStructure: part, envelope } = message;
	check(
		flag(message.flags, "\\Draft"),
		"A mensagem não está marcada como rascunho.",
	);
	check(
		part?.type.toLowerCase() === "text/plain" &&
			!part.childNodes?.length &&
			part.disposition?.toLowerCase() !== "attachment" &&
			!part.parameters?.name &&
			!part.dispositionParameters?.filename &&
			!envelope?.cc?.length &&
			!envelope?.bcc?.length &&
			!envelope?.inReplyTo &&
			(envelope?.to?.length ?? 0) <= 1,
		"Edite no webmail para preservar anexos, formatação, respostas e destinatários adicionais.",
	);
}
async function messages(
	client: ImapFlow,
	source: Source,
	uids: number[],
	edit: boolean,
) {
	const rows = await client.fetchAll(
		uids.join(","),
		{
			envelope: true,
			flags: true,
			...(edit && { bodyStructure: true }),
		},
		{ uid: true },
	);
	const byId = new Map(rows.map((m) => [m.uid, m]));
	check(
		rows.length === uids.length,
		"O conjunto de mensagens mudou. Refaça a prévia.",
	);
	return uids.map((uid) => {
		const row = byId.get(uid);
		check(
			row && !flag(row.flags, "\\Deleted"),
			"Mensagem indisponível ou marcada para exclusão.",
		);
		if (edit) editable(row);
		return {
			...source,
			uid,
			de: address(row.envelope?.from),
			assunto: row.envelope?.subject?.slice(0, 200),
		};
	});
}
function compare(
	before: OrganizationPreview | undefined,
	now: OrganizationPreview,
) {
	check(before, "Prévia obrigatória. Refaça a proposta no painel.");
	check(
		before.conta === now.conta &&
			before.pasta === now.pasta &&
			before.uidValidity === now.uidValidity &&
			before.destino === now.destino &&
			before.destinoUidValidity === now.destinoUidValidity &&
			before.para === now.para &&
			before.assunto === now.assunto &&
			before.mensagens?.length === now.mensagens?.length &&
			(!now.mensagens ||
				now.mensagens.every((m, i) => {
					const previous = before.mensagens?.[i];
					return (
						previous &&
						m.uid === previous.uid &&
						m.conta === previous.conta &&
						m.pasta === previous.pasta &&
						m.uidValidity === previous.uidValidity &&
						m.assunto === previous.assunto &&
						JSON.stringify(m.de) === JSON.stringify(previous.de)
					);
				})),
		"A pasta, o UIDVALIDITY ou os dados da operação mudaram. Refaça a prévia.",
	);
}
async function authorize(args: Args) {
	check(
		args.confirmar === true && args.validar && (await args.validar()) !== false,
		"Não foi possível confirmar a autorização.",
	);
}
function sameSource(client: ImapFlow, preview: OrganizationPreview) {
	const box = client.mailbox;
	check(
		box &&
			box.path === preview.pasta &&
			box.readOnly === false &&
			validity(box.uidValidity) === preview.uidValidity,
		"A pasta ou o UIDVALIDITY de origem mudou. Refaça a prévia.",
	);
}

// Re-read the server's folder roles before MOVE. A mailbox can acquire the
// Trash role without its path or UIDVALIDITY changing.
async function checkedFolders(client: ImapFlow, action: string, args: Args) {
	const { pasta, destino, especiais } = args;
	const all = await client.list();
	const virtual =
		args.virtual && physicalPath(client.namespace?.prefix, args.virtual);
	const list = virtual ? visibleFolders(all, especiais?.lixeira) : all;
	const { folders, conflict } = resolveFolderRoles(
		list,
		virtual ? { rascunhos: especiais?.rascunhos } : especiais,
	);
	check(
		!conflict,
		"Confira as pastas de rascunhos e lixeira autorizadas e as marcações do servidor.",
	);
	if (action === "criar_pasta") {
		// Exclude the real trash and its descendants even when the provider
		// uses a localized special-use path or a nonstandard delimiter.
		const delimiter =
			client.namespace?.delimiter === undefined
				? all.find((row) => row.delimiter)?.delimiter
				: client.namespace.delimiter;
		const hidden = hiddenTrash(all, especiais?.lixeira);
		check(
			!trashPath(pasta, especiais?.lixeira, delimiter ?? undefined) &&
				!hidden.has(pasta),
			"Pasta indisponível.",
			"FOLDER_NOT_AUTHORIZED",
		);
		newFolder(
			client,
			all.filter((item) => !hidden.has(item.path)),
			pasta,
			delimiter,
		);
		return;
	}
	let create: string | undefined;
	if (virtual && (pasta === virtual || destino === virtual)) {
		const state = storageState(all, virtual);
		check(state !== "invalid", "Lixeira indisponível.");
		if (state === "missing") {
			check(destino === virtual, "Lixeira indisponível.");
			create = virtual;
		}
		folders.set(virtual, "\\Trash");
	}
	const trash = virtual ? undefined : hiddenTrash(all, especiais?.lixeira);
	check(folders.has(pasta), "Pasta indisponível. Consulte listar_pastas.");
	const source = folders.get(pasta)?.toLowerCase();
	check(
		action === "restaurar"
			? source === "\\trash"
			: source !== "\\trash" && !trash?.has(pasta),
		"Use restaurar somente a partir da pasta de lixeira autorizada.",
	);
	if (action === "salvar_rascunho" || action === "editar_rascunho")
		check(source === "\\drafts", "Use a pasta de rascunhos autorizada.");
	if (action === "salvar_rascunho") return;
	path(client, destino);
	check(destino !== pasta, "Escolha uma pasta de destino diferente.");
	check(folders.has(destino), "Destino indisponível. Consulte listar_pastas.");
	const target = folders.get(destino)?.toLowerCase();
	check(
		action === "editar_rascunho" || action === "mover_para_lixeira"
			? target === "\\trash"
			: target !== "\\trash" && !trash?.has(destino),
		"Para mover para a lixeira, indique a lixeira autorizada e use a operação específica.",
	);
	return create;
}

async function move(
	client: ImapFlow,
	action: string,
	args: Args,
	preview: Result,
	target: string,
	uids: number[],
) {
	check(
		!(await checkedFolders(client, action, args)),
		"Destino indisponível. Refaça a prévia.",
	);
	check(
		(await destination(client, target)) === preview.destinoUidValidity,
		"O UIDVALIDITY do destino mudou. Refaça a prévia.",
	);
	await authorize(args);
	sameSource(client, preview);
	nativeMove(client, uids.length);
	const moved = await client.messageMove(uids.join(","), target, { uid: true });
	check(
		moved,
		"MOVE sem confirmação. Confira origem e destino antes de repetir.",
	);
	const result: Result = {
		...preview,
		estado: moveStates.accepted,
	};
	if (moved.uidValidity && moved.uidMap) {
		result.destinoUidValidity = String(moved.uidValidity);
		result.novosUids = uids.flatMap((uid) => {
			const novoUid = moved.uidMap?.get(uid);
			return novoUid ? [{ uid, novoUid }] : [];
		});
		if (
			result.novosUids.length !== uids.length ||
			result.destinoUidValidity !== preview.destinoUidValidity
		) {
			result.parcial = true;
			result.estado = moveStates.partial;
		}
	}
	return result;
}

// Keep the approved public preview logical. Only this IMAP boundary resolves the
// storage path, including the namespace advertised for this connection.
function mapPaths<T extends Result>(value: T, from: string, to: string): T {
	const map = (name: string) => (name === from ? to : name);
	return {
		...value,
		pasta: map(value.pasta),
		...(value.destino && { destino: map(value.destino) }),
		...(value.mensagens && {
			mensagens: value.mensagens.map((m) => ({ ...m, pasta: map(m.pasta) })),
		}),
	};
}
export async function organize(
	client: ImapFlow,
	action: string,
	args: Args,
): Promise<Result> {
	if (reservedPath(args.pasta) || reservedPath(args.destino ?? ""))
		throw new OrganizationError("Pasta indisponível.");
	if (!args.virtual) return operate(client, action, args);
	check(
		(args.pasta === trashAlias) === (action === "restaurar") &&
			(args.destino === trashAlias) ===
				(action === "mover_para_lixeira" || action === "editar_rascunho"),
		"Confira a operação e a pasta de lixeira autorizada.",
	);
	const target = physicalPath(client.namespace?.prefix, args.virtual);
	const actual = {
		...args,
		pasta: args.pasta === trashAlias ? target : args.pasta,
		destino: args.destino === trashAlias ? target : args.destino,
		previa: args.previa && mapPaths(args.previa, trashAlias, target),
	};
	return mapPaths(await operate(client, action, actual), target, trashAlias);
}
async function operate(
	client: ImapFlow,
	action: string,
	args: Args,
): Promise<Result> {
	try {
		check(isChange(action), "Operação IMAP inválida.");
		const { conta, pasta, destino } = args;
		const write = args.confirmar === true;
		path(client, pasta);
		const create = await checkedFolders(client, action, args);
		const preview: Result = { conta, pasta };
		if (action === "criar_pasta") {
			if (!write) return preview;
			compare(args.previa, preview);
			await authorize(args);
			const created = await client
				.mailboxCreate(pasta)
				.catch((error: unknown) => {
					if (
						error &&
						typeof error === "object" &&
						"serverResponseCode" in error &&
						error.serverResponseCode === "NOPERM"
					)
						throw new OrganizationError(
							"O servidor IMAP negou a criação. Confira a permissão de criar pastas no provedor.",
							"IMAP_CREATE_DENIED",
						);
					throw error;
				});
			// ImapFlow returns created:false for ALREADYEXISTS, including a
			// concurrent CREATE after LIST. Never grant access on that response.
			check(
				created?.created !== false,
				"A pasta já existe.",
				"FOLDER_ALREADY_EXISTS",
			);
			check(
				created?.created && created.path === pasta,
				"Criação não confirmada. Consulte listar_pastas.",
				"OPERATION_UNCONFIRMED",
			);
			return { ...preview, estado: "Pasta criada." };
		}

		const edit = action === "editar_rascunho";
		const save = action === "salvar_rascunho";
		const contents = edit || save ? draft.parse(args) : undefined;
		if (contents) {
			preview.para = contents.para;
			preview.assunto = contents.assunto;
		}
		let uids: number[] = [];
		if (!save) {
			uids = ids.parse(edit ? [args.uid] : args.uids);
			check(
				new Set(uids).size === uids.length,
				"O lote contém UIDs repetidos.",
			);
			nativeMove(client, uids.length);
			preview.destino = destino;
			if (!create)
				preview.destinoUidValidity = await destination(client, destino!);
		}
		const lock = await client.getMailboxLock(pasta, { readOnly: !write });
		try {
			const box = client.mailbox;
			check(
				box && box.path === pasta && box.readOnly === !write,
				"O servidor não confirmou a pasta ou o modo solicitado.",
			);
			const uidValidity = validity(box.uidValidity);
			preview.uidValidity = uidValidity;
			if (!save) {
				check(
					args.uidValidity === uidValidity,
					"UIDVALIDITY mudou. Consulte as mensagens novamente.",
				);
				preview.mensagens = await messages(
					client,
					{ conta, pasta, uidValidity },
					uids,
					edit,
				);
			}
			if (!write) return preview;
			compare(args.previa, preview);
			if (create) {
				await authorize(args);
				sameSource(client, preview);
				const made = await client.mailboxCreate(create);
				check(
					made?.created && made.path === create,
					"Não foi possível preparar a lixeira. Refaça a prévia.",
				);
				preview.destinoUidValidity = await destination(client, create);
			}
			if (!contents)
				return await move(client, action, args, preview, destino!, uids);

			const flags = box.permanentFlags;
			check(
				!flags || flags.has("\\Draft") || flags.has("\\*"),
				"Esta pasta não permite marcar rascunhos.",
			);
			const message = await new MailComposer({
				from: contents.de,
				to: contents.para,
				subject: contents.assunto,
				text: contents.texto,
				attachments: args.getAttachments?.(),
				disableFileAccess: true,
				disableUrlAccess: true,
			})
				.compile()
				.build();
			await authorize(args);
			sameSource(client, preview);
			const appended = await client.append(pasta, message, ["\\Draft"]);
			check(
				appended,
				"Gravação não confirmada. Confira os rascunhos antes de repetir.",
			);
			// Without APPENDUID the library may guess a UID from a sequence number.
			if (appended.uidValidity && appended.uid) {
				preview.uid = appended.uid;
				if (String(appended.uidValidity) !== uidValidity) {
					return {
						...preview,
						uidValidity: String(appended.uidValidity),
						parcial: true,
						estado:
							"Rascunho salvo com UIDVALIDITY diferente. Confira a pasta. Nenhum original foi movido.",
					};
				}
			}
			if (save) return { ...preview, estado: "Rascunho salvo sem envio." };
			// APPEND and MOVE are separate. Never attempt rollback by deleting mail.
			try {
				const moved = await move(client, action, args, preview, destino!, uids);
				return {
					...moved,
					estado: moved.parcial
						? "Novo rascunho salvo. Confira a versão anterior e a lixeira."
						: "Novo rascunho salvo sem envio. O servidor aceitou mover a versão anterior para a lixeira.",
				};
			} catch {
				return {
					...preview,
					parcial: true,
					estado:
						"Novo rascunho salvo sem envio. Não foi possível confirmar a movimentação da versão anterior. Confira Rascunhos e Lixeira antes de repetir.",
				};
			}
		} finally {
			lock.release();
		}
	} catch (err) {
		if (err instanceof OrganizationError) throw err;
		if (err instanceof z.ZodError)
			throw new OrganizationError("Dados inválidos para a operação IMAP.");
		throw new OrganizationError(
			"O servidor não confirmou a operação IMAP. Verifique as pastas antes de repetir.",
			args.confirmar ? "OPERATION_UNCONFIRMED" : undefined,
		);
	}
}

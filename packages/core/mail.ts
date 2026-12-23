import {
	visibleFolders,
	physicalPath,
	trashAlias,
	reservedPath,
	storageState,
} from "./trash";
import { ImapFlow } from "imapflow";
import { imapCapabilities } from "./imap-capabilities";
import { resolveFolderRoles } from "./folder-roles";
import type { FolderRoles, Mailbox } from "./models";
import { mailEndpoint } from "./mail-endpoint";
import { scanInbox } from "./alerts";
import { scanDelivery } from "./delivery-scan";
import { attachments, readText } from "./message";
import { envelope, search, SearchError } from "./search";
import { folderName, isChange } from "./tools";
export async function imapClient({
	host,
	email,
	usuario,
	senha,
	access_token,
}: Pick<Mailbox, "host" | "email" | "usuario" | "senha"> & {
	access_token?: string;
}) {
	const client = new ImapFlow({
		...(await mailEndpoint(host)),
		port: 993,
		secure: true,
		tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
		auth: access_token
			? { user: email, accessToken: access_token }
			: { user: usuario || email, pass: senha },
		logger: false,
		disableAutoIdle: true,
		connectionTimeout: 15000,
		greetingTimeout: 15000,
		socketTimeout: 30000,
	});
	client.on("error", () => {});
	return client;
}

export async function consultar(account, op, args) {
	const client = await imapClient(account);
	try {
		return await lerCaixa(client, op, args);
	} finally {
		client.close();
	}
}

async function listFolders(
	client: ImapFlow,
	allowed?: string[],
	assigned?: FolderRoles,
	virtual?: string,
) {
	// Somente o painel omite a lista. Uma lista vazia nunca concede acesso.
	const permitted = allowed === undefined ? undefined : new Set(allowed);
	const pastas: { pasta: string; usoEspecial?: string }[] = [];
	const list = await client.list();
	const { folders } = resolveFolderRoles(
		virtual ? visibleFolders(list, assigned?.lixeira) : list,
		virtual ? { rascunhos: assigned?.rascunhos } : assigned,
	);
	if (virtual && permitted?.has(trashAlias)) folders.set(trashAlias, "\\Trash");
	for (const [pasta, usoEspecial] of folders) {
		if (permitted && (reservedPath(pasta) || !permitted.has(pasta))) continue;
		pastas.push({ pasta, ...(usoEspecial && { usoEspecial }) });
	}
	return { pastas };
}

export async function lerCaixa(client, action, args: any[] = []) {
	const allowed = [
		"status",
		"monitor",
		"listar",
		"listar_pastas",
		"ler",
		"buscar",
		"anexos",
		"baixar",
		"resposta",
	];
	if (!allowed.includes(action) && !isChange(action))
		throw Error("comando inválido");
	if (
		["ler", "anexos", "baixar", "resposta"].includes(action) &&
		(args.length < 2 ||
			args.slice(0, 2).some((x) => !/^[1-9][0-9]{0,19}$/.test(x)) ||
			Number(args[1]) > 4294967295)
	)
		throw Error("use ler UIDVALIDITY UID");
	await client.connect();
	let checkingInbox = false;
	try {
		if (isChange(action)) {
			const { organize } = await import("./organization");
			return await organize(client, action, args[0]);
		}
		if (action === "listar_pastas")
			return await listFolders(
				client,
				args[0].pastas,
				args[0].especiais,
				args[0].virtual,
			);
		const options =
			action === "buscar" ? args[0] : { pasta: args[3], conta: args[4] };
		const { pasta: logical = "INBOX", conta } = options;
		const scope = action === "buscar" ? options : args[5];
		if ((conta || scope?.virtual) && reservedPath(logical))
			throw new SearchError("Pasta indisponível.");
		const pasta =
			logical === trashAlias && scope?.virtual
				? physicalPath(client.namespace?.prefix, scope.virtual)
				: logical;
		if (scope?.virtual && logical === trashAlias) {
			const state = storageState(await client.list(), pasta);
			if (state === "invalid") throw new SearchError("Pasta indisponível.");
			if (state === "missing") {
				if (
					!["status", "listar", "buscar"].includes(action) ||
					options.uidValidity ||
					options.cursor ||
					options.uid ||
					options.aposUid
				)
					throw new SearchError(
						"A pasta está vazia. Consulte seu estado novamente.",
					);
				return {
					conta,
					pasta: logical,
					total: 0,
					...(action === "status"
						? { recursosImap: imapCapabilities(client) }
						: { mensagens: [] }),
					...(action === "buscar" && { encontradas: 0, proximoCursor: null }),
				};
			}
		}
		if (
			scope?.virtual &&
			logical !== trashAlias &&
			logical !== "INBOX" &&
			!visibleFolders(await client.list(), scope.especiais?.lixeira).some(
				(f) => f.path === logical,
			)
		)
			throw new SearchError("Pasta indisponível.");
		if (!folderName.safeParse(pasta).success || !pasta.trim())
			throw new SearchError("Pasta inválida.");
		// ImapFlow acrescenta o prefixo do namespace a caminhos relativos.
		// Exija o nome exato antes mesmo de emitir EXAMINE.
		const prefix = client.namespace?.prefix;
		if (
			pasta !== "INBOX" &&
			(pasta.toUpperCase() === "INBOX" || (prefix && !pasta.startsWith(prefix)))
		)
			throw new SearchError(
				"Use o caminho completo retornado por listar_pastas.",
			);
		checkingInbox =
			pasta === "INBOX" &&
			!conta &&
			(action === "status" || action === "monitor");
		const lock = await client.getMailboxLock(pasta, { readOnly: true });
		try {
			if (!client.mailbox?.readOnly)
				throw Error("abertura somente leitura não confirmada");
			const box = client.mailbox;
			if (box.path !== undefined && box.path !== pasta)
				throw new SearchError("A pasta aberta difere da solicitada.");
			checkingInbox = false;
			const status = {
				total: box.exists,
				uidValidity: String(box.uidValidity),
				uidNext: Number(box.uidNext),
			};
			const folder = { conta, pasta: logical, uidValidity: status.uidValidity };
			if (action === "status")
				return options.pasta !== undefined || conta
					? { ...status, ...folder, recursosImap: imapCapabilities(client) }
					: status;
			if (action === "monitor") {
				const inbox = args[1]
					? await scanInbox(client, status, args[0], args[1])
					: status;
				if (!args[2]) return inbox;
				try {
					return {
						...inbox,
						deliveryOk: true,
						delivery: await scanDelivery(client, status, args[2].cursor),
					};
				} catch {
					// Keep ordinary alerts working and retry the same range next cycle.
					return { ...inbox, deliveryOk: false };
				}
			}
			if (action === "buscar")
				return {
					...status,
					...folder,
					...(await search(client, folder, options)),
				};
			if (action === "listar") {
				if (!box.exists) return { ...status, ...folder, mensagens: [] };
				const rows = await client.fetchAll(
					`${Math.max(1, box.exists - 9)}:${box.exists}`,
					{ envelope: true, internalDate: true },
				);
				return {
					...status,
					...folder,
					mensagens: rows.reverse().map((m) => envelope(m, folder)),
				};
			}
			if (args[0] !== status.uidValidity)
				throw new SearchError("UIDVALIDITY mudou. Consulte a pasta novamente.");
			const msg = await client.fetchOne(
				Number(args[1]),
				{ envelope: true, bodyStructure: true },
				{ uid: true },
			);
			if (!msg || msg.uid !== Number(args[1]))
				throw Error("mensagem não encontrada");
			if (action === "resposta") {
				const e = msg.envelope;
				return {
					para: (e.replyTo?.[0] ?? e.from?.[0])?.address,
					assunto: "Re: " + (e.subject ?? "").slice(0, 190),
					referencia: e.messageId,
				};
			}
			if (action === "anexos" || action === "baixar")
				return await attachments(
					client,
					msg,
					action,
					args[2],
					args[6] === true,
				);
			return { ...folder, ...(await readText(client, msg)) };
		} finally {
			lock.release();
		}
	} catch (error) {
		if (checkingInbox) {
			const code = (error as { code?: string } | null)?.code;
			if (!code || code === "NotFound")
				throw Object.assign(Error("INBOX indisponível"), {
					code: "MAIL_INBOX_UNAVAILABLE",
				});
		}
		// Server diagnostics may echo the physical mailbox name.
		if (
			!isChange(action) &&
			(args[0]?.virtual || args[5]?.virtual) &&
			!(error instanceof SearchError)
		)
			throw new SearchError("Pasta indisponível.");
		throw error;
	} finally {
		try {
			await client.logout();
		} catch {
			client.close();
		}
	}
}

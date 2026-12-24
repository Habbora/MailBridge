import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { englishField, englishTool } from "./mcp-english";
import { moveStates } from "./tools";

const fields = new Map(
	Object.entries({
		permissoes: "permissions",
		pastas: "folders",
		usoEspecial: "specialUse",
		recursosImap: "imapCapabilities",
		moveNativo: "nativeMove",
		encontrado: "found",
		encontradas: "matches",
		mensagens: "messages",
		recebido: "receivedAt",
		proximoCursor: "nextCursor",
		trecho: "snippet",
		truncado: "truncated",
		formato: "format",
		motivo: "reason",
		tipo: "type",
		bytesMime: "mimeBytes",
		estado: "status",
		operacao: "operation",
		previa: "preview",
		destinoUidValidity: "destinationUidValidity",
		parcial: "partial",
		novosUids: "newUids",
		novoUid: "newUid",
		expiraEm: "expiresAt",
	}),
);
const permissions = new Map(
	Object.entries({
		ler: "read",
		anexos: "attachments",
		enviar: "proposeEmail",
		organizar: "organize",
		rascunhos: "drafts",
		apagar: "trash",
		restaurar: "restore",
		editar: "editDrafts",
		autoEnviar: "autoSend",
		autoMover: "autoMove",
		autoCriarPasta: "autoCreateFolder",
		proporCriacaoPasta: "proposeFolderCreation",
		criacaoDesativada: "folderCreationDisabled",
		autoApagar: "autoTrash",
	}),
);
const states = new Map(
	Object.entries({
		"Aguardando aprovação no painel": "Awaiting approval in the dashboard",
		"Pasta criada.": "Folder created",
		"Envio aceito pelo servidor SMTP": "Accepted by the SMTP server",
		[moveStates.accepted]: "Move accepted by the IMAP server",
		[moveStates.partial]:
			"Partial or inconsistent move. Check both folders before retrying.",
		pendente: "pending",
		cancelado: "cancelled",
		conectado: "connected",
		"não conectado": "not connected",
		"aguardando OAuth": "awaiting OAuth",
		"expirado ou indisponível": "expired or unavailable",
	}),
);

// Translate only protocol-owned constants. Folder paths (including aliases),
// snippets, subjects, provider names, filenames and user content are opaque.
function translate(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(translate);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(
				([key]) => !["virtual", "lixeiraVirtual", "especiais"].includes(key),
			)
			.map(([key, raw]) => {
				const field = fields.get(key) ?? englishField(key);
				if (key === "estado") return [field, states.get(raw) ?? raw];
				if (key === "operacao") return [field, englishTool(raw).name];
				if (key === "permissoes" && Array.isArray(raw)) {
					return [
						field,
						raw.flatMap((name) =>
							permissions.has(name) ? [permissions.get(name)] : [],
						),
					];
				}
				if (
					key === "motivo" &&
					raw === "Nenhum texto legível no corpo da mensagem."
				)
					return [field, "No readable text in the message body."];
				return [field, translate(raw)];
			}),
	);
}

const check =
	"Check the account and folder permissions, connection and message identifiers.";
const review = "Generate a new preview.";
const list = "Check list_folders for the exact path.";
const errors = new Map(
	Object.entries({
		"O servidor SMTP recusou o envio.":
			"The SMTP server rejected the submission. Do not resend automatically.",
		"Envio SMTP não confirmado. Confira a caixa antes de repetir. Não reenvie automaticamente.":
			"SMTP delivery was not confirmed. Check the mailbox before trying again. Do not resend automatically.",
		"A prévia não corresponde à operação solicitada. Refaça a consulta.":
			"The preview does not match the requested operation. Repeat the query.",
		"Use AAAA-MM-DD ou data e hora ISO com fuso.":
			"Use YYYY-MM-DD or an ISO timestamp with a time zone.",
		"Use um limite entre 1 e 100.": "Set limit to a value between 1 and 100.",
		"UID inválido.": "Invalid UID.",
		"Cursor de envios inválido. Reinicie a consulta com os mesmos filtros.":
			"Invalid sent email cursor. Restart the search with the same filters.",
		"Informe o uidValidity da pasta para pesquisar por UID.":
			"Provide the folder's uidValidity to search by UID.",
		"UIDVALIDITY mudou. Consulte a pasta novamente.":
			"UIDVALIDITY changed. Check the folder again.",
		"Cursor inválido ou UIDVALIDITY alterado. Reinicie a busca na mesma conta e pasta com os mesmos filtros.":
			"Invalid cursor or changed UIDVALIDITY. Restart the search with the same account, folder and filters.",
		"Busca IMAP incompleta. Repita a mesma página antes de avançar o UID.":
			"Incomplete IMAP search. Retry this page before advancing the UID.",
		"Lote IMAP incompleto. Repita a mesma página antes de avançar o UID.":
			"Incomplete IMAP batch. Retry this page before advancing the UID.",
		"A pasta está vazia. Consulte seu estado novamente.":
			"The folder is empty. Check its status again.",
		"Pasta inválida.": "Invalid folder.",
		"Use o caminho completo retornado por listar_pastas.": list,
		"A pasta aberta difere da solicitada.":
			"The server opened a different folder.",
		"Informe a pasta exata.": list,
		"Use o caminho completo retornado por listar_pastas, incluindo o prefixo.":
			"Use the full path returned by list_folders, including the prefix.",
		"A pasta já existe.": "The folder already exists.",
		"Caminho de pasta inválido.": "Invalid folder path.",
		"A pasta pai precisa existir e aceitar subpastas.":
			"The parent folder must exist and allow subfolders.",
		"O servidor precisa aceitar MOVE nativo.":
			"The server must support native MOVE.",
		"O lote excede o limite IMAP do servidor. Divida em lotes menores.":
			"The batch exceeds the server's IMAP limit. Split it into smaller batches.",
		"UIDVALIDITY não informado pelo servidor.":
			"The server did not provide UIDVALIDITY.",
		"Não foi possível verificar a pasta de destino.":
			"Could not verify the destination folder.",
		"A mensagem não está marcada como rascunho.":
			"The message is not marked as a draft.",
		"Edite no webmail para preservar anexos, formatação, respostas e destinatários adicionais.":
			"Use webmail to preserve attachments, formatting, reply headers and additional recipients.",
		"O conjunto de mensagens mudou. Refaça a prévia.":
			"The selected messages changed. " + review,
		"Mensagem indisponível ou marcada para exclusão.":
			"Message unavailable or marked for deletion.",
		"Prévia obrigatória. Refaça a proposta no painel.":
			"A preview is required. Create a new proposal for dashboard approval.",
		"A pasta, o UIDVALIDITY ou os dados da operação mudaram. Refaça a prévia.":
			"The folder, UIDVALIDITY or operation details changed. " + review,
		"Não foi possível confirmar a autorização.":
			"Authorization could not be confirmed.",
		"A pasta ou o UIDVALIDITY de origem mudou. Refaça a prévia.":
			"The source folder or UIDVALIDITY changed. " + review,
		"O UIDVALIDITY do destino mudou. Refaça a prévia.":
			"The destination UIDVALIDITY changed. " + review,
		"MOVE sem confirmação. Confira origem e destino antes de repetir.":
			"MOVE was not confirmed. Check the source and destination before retrying.",
		"Pasta indisponível.": "Folder unavailable.",
		"Operação IMAP inválida.": "Invalid IMAP operation.",
		"Lixeira indisponível.": "Trash folder unavailable.",
		"Confira a operação e a pasta de lixeira autorizada.":
			"Check the requested operation and authorized trash folder.",
		"Destino indisponível. Refaça a prévia.":
			"Destination unavailable. " + review,
		"Confira as pastas de rascunhos e lixeira autorizadas e as marcações do servidor.":
			"Check the authorized drafts and trash folders and the server's special-use flags.",
		"Para a lixeira, use a operação específica.":
			"Use move_to_trash or restore_messages for the trash folder.",
		"Criação não confirmada. Consulte listar_pastas.":
			"Folder creation was not confirmed. " + list,
		"Pasta indisponível. Consulte listar_pastas.":
			"Folder unavailable. " + list,
		"Use restaurar somente a partir da pasta de lixeira autorizada.":
			"Use restore_messages only from the authorized trash folder.",
		"Use a pasta de rascunhos autorizada.": "Use the authorized drafts folder.",
		"Escolha uma pasta de destino diferente.":
			"Choose a different destination folder.",
		"Destino indisponível. Consulte listar_pastas.":
			"Destination unavailable. " + list,
		"Para mover para a lixeira, indique a lixeira autorizada e use a operação específica.":
			"Specify the authorized trash folder and use move_to_trash.",
		"O lote contém UIDs repetidos.": "The batch contains duplicate UIDs.",
		"O servidor não confirmou a pasta ou o modo solicitado.":
			"The server did not confirm the requested folder or mode.",
		"UIDVALIDITY mudou. Consulte as mensagens novamente.":
			"UIDVALIDITY changed. Check the messages again.",
		"Não foi possível preparar a lixeira. Refaça a prévia.":
			"Could not prepare the trash folder. " + review,
		"Esta pasta não permite marcar rascunhos.":
			"This folder does not allow the draft flag.",
		"Gravação não confirmada. Confira os rascunhos antes de repetir.":
			"Save was not confirmed. Check your drafts before retrying.",
		"Dados inválidos para a operação IMAP.":
			"Invalid data for the IMAP operation.",
		"O servidor não confirmou a operação IMAP. Verifique as pastas antes de repetir.":
			"The server did not confirm the IMAP operation. Check the folders before retrying.",
		"Há operações em andamento usando o saldo da franquia. Tente novamente em instantes.":
			"Pending operations are using the remaining allowance. Try again shortly.",
	}),
);
export function englishError(message: string) {
	const rate = /^Limite de uso atingido\. Tente novamente em (\d+) s\.$/.exec(
		message,
	);
	if (rate) return "Rate limit reached. Try again in " + rate[1] + " seconds.";
	const quota =
		/^Franquia mensal de (consultas|alterações|envios) esgotada\. Consulte sua assinatura no MailBridge\.$/.exec(
			message,
		);
	if (quota) {
		const category =
			quota[1] === "consultas"
				? "queries"
				: quota[1] === "alterações"
					? "changes"
					: "sent emails";
		return (
			"Monthly allowance for " +
			category +
			" exhausted. Check your MailBridge subscription."
		);
	}
	return errors.get(message) ?? check;
}

export function englishResult(result: CallToolResult): CallToolResult {
	return {
		...result,
		content: result.content.map((item) => {
			if (item.type !== "text") return item;
			if (result.isError)
				return result.structuredContent?.code
					? item
					: { ...item, text: englishError(item.text) };
			return {
				...item,
				text: JSON.stringify(translate(JSON.parse(item.text))),
			};
		}),
	};
}

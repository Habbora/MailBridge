import { test, expect } from "bun:test";
import { z } from "zod";
import {
	catalog,
	describeTools,
	protocolCatalog,
} from "../../packages/core/tools";
import { internalArguments } from "../../packages/core/mcp-english";
import { englishResult } from "../../packages/core/mcp-result";

const full = {
	ler: true,
	anexos: true,
	organizar: true,
	apagar: true,
	restaurar: true,
	editar: true,
	rascunhos: true,
	enviar: true,
	autoEnviar: true,
	gerenciar: true,
};

test("MCP publica um único catálogo em inglês, mantendo os validadores de cada operação interna", () => {
	const expected = [
		"list_accounts",
		"list_folders",
		"status",
		"list_messages",
		"search_messages",
		"read_message",
		"list_attachments",
		"download_attachment",
		"create_folder",
		"move_messages",
		"move_to_trash",
		"restore_messages",
		"import_chat_pdf",
		"prepare_pdf_upload",
		"save_draft",
		"edit_draft",
		"list_sent_emails",
		"get_proposal_status",
		"propose_email",
		"propose_reply",
		"send_email",
		"reply_to_email",
		"list_providers",
		"create_provider",
		"start_account_setup",
		"get_account_setup",
	];
	const publicTools = describeTools(full);
	expect(publicTools.map((t) => t.name)).toEqual(expected);
	const internal = catalog(full);
	const data: Record<string, unknown> = {
		account: crypto.randomUUID(),
		folder: "Lixeira",
		uid: 13,
		uidValidity: "102",
		afterUid: 1,
		cursor: "opaque",
		limit: 40,
		from: "nome",
		subject: "conta",
		since: "2026-02-01",
		before: "2026-03-10T14:00-03:00",
		unread: true,
		replied: false,
		status: "opened",
		text: "Olá mundo",
		part: "2.1",
		temporary: true,
		file: {
			download_url: "https://files.oaiusercontent.com/example",
			file_id: "file-test",
		},
		filename: "teste.pdf",
		sha256: "a".repeat(64),
		attachmentIds: [crypto.randomUUID()],
		uids: [1, 2],
		destination: "Arquivo/Ideias",
		to: "teste@example.org",
		name: "Criar provedor",
		host: "imap.example.org",
		smtp: "smtp.example.org",
		port: 587,
		provider: "projeto",
		id: crypto.randomUUID(),
	};
	for (const tool of protocolCatalog(full)) {
		const original = internal.get(tool.operation)!;
		const info = publicTools.find((t) => t.name === tool.name)!;
		expect(info.annotations.readOnlyHint).toBe(original.readOnly);
		expect(info.description).toMatch(/^[ -~]+$/);
		const fields = Object.keys(tool.shape);
		expect(Object.keys(info.inputSchema.properties!)).toEqual(fields);
		expect(fields.every((k) => Object.hasOwn(data, k))).toBe(true);
		const values = Object.fromEntries(fields.map((k) => [k, data[k]]));
		const validated = z.object(tool.shape).strict().parse(values);
		const canonical = internalArguments(validated);
		expect(Object.keys(canonical)).toEqual(Object.keys(original.shape));
		expect(z.object(original.shape).strict().parse(canonical)).toEqual(
			canonical,
		);
	}
	const status = protocolCatalog(full).find((t) => t.name === "status")!;
	expect(
		z.object(status.shape).strict().safeParse({ conta: data.account }).success,
	).toBe(false);
	const search = protocolCatalog({ ...full, ler: false }).find(
		(t) => t.name === "search_messages",
	)!;
	expect(search.shape.text).toBeUndefined();
});

function translate(data: unknown) {
	const [item] = englishResult({
		content: [{ type: "text", text: JSON.stringify(data) }],
	}).content;
	if (item.type !== "text") throw Error();
	return JSON.parse(item.text);
}

test("o catálogo informa a execução por caixa sem expor a configuração privada da lixeira", () => {
	const tools = describeTools(full);
	for (const [tool, permission] of [
		["move_messages", "autoMove"],
		["move_to_trash", "autoTrash"],
	]) {
		const spec = tools.find((t) => t.name === tool)!;
		expect(spec.description).toContain(permission);
		expect(spec.description).toContain("immediately");
		expect(spec.description).toContain("approval");
		expect(spec.inputSchema.properties).not.toHaveProperty(permission);
	}
	expect(
		tools.find((t) => t.name === "restore_messages")!.description,
	).toContain("must approve");
	expect(JSON.stringify(tools)).not.toMatch(/MBVault-|virtual/i);
	expect(
		translate({
			permissoes: ["autoMover", "autoApagar", "lixeiraVirtual"],
			virtual: "MBVault-private",
			especiais: { lixeira: "Trash" },
			previa: { lixeiraVirtual: true, destino: "Lixeira" },
		}),
	).toEqual({
		permissions: ["autoMove", "autoTrash"],
		preview: { destination: "Lixeira" },
	});
});

test("a tradução MCP preserva caminhos, trechos, anexos e valores reais que coincidem com termos do protocolo", () => {
	const text = "Aguardando aprovação no painel";
	const original = {
		estado: text,
		operacao: "mover_mensagens",
		previa: {
			conta: "id",
			pasta: "Lixeira",
			destino: "Lidos/pendente",
			destinoUidValidity: "166",
			mensagens: [
				{
					assunto: text,
					de: ["nome@example.org"],
					trecho: "mover_mensagens",
					truncado: false,
				},
			],
		},
	};
	expect(translate(original)).toEqual({
		status: "Awaiting approval in the dashboard",
		operation: "move_messages",
		preview: {
			account: "id",
			folder: "Lixeira",
			destination: "Lidos/pendente",
			destinationUidValidity: "166",
			messages: [
				{
					subject: text,
					from: ["nome@example.org"],
					snippet: "mover_mensagens",
					truncated: false,
				},
			],
		},
	});
	expect(
		translate([
			{
				nome: "anexo",
				parte: "1",
				tipo: "image/png",
				bytesMime: 12,
				base64: "VGVzdGU=",
			},
		]),
	).toEqual([
		{
			name: "anexo",
			part: "1",
			type: "image/png",
			mimeBytes: 12,
			base64: "VGVzdGU=",
		},
	]);
	expect(translate({ permissoes: ["ler", "rascunhos", "autoEnviar"] })).toEqual(
		{ permissions: ["read", "drafts", "autoSend"] },
	);
	expect(
		translate({
			recursosImap: { moveNativo: true, uidPlus: true, usoEspecial: false },
		}),
	).toEqual({
		imapCapabilities: { nativeMove: true, uidPlus: true, specialUse: false },
	});
	expect(
		translate({ encontradas: 0, mensagens: [], proximoCursor: null }),
	).toEqual({ matches: 0, messages: [], nextCursor: null });
});

test("erros de cota, cursor e SMTP são traduzidos sem repassar mensagens privadas do servidor", () => {
	const error = (text: string) => {
		const result = englishResult({
			isError: true,
			content: [{ type: "text", text }],
		});
		expect(result.isError).toBe(true);
		const [item] = result.content;
		if (item.type !== "text") throw Error();
		return item.text;
	};
	expect(
		error(
			"Franquia mensal de alterações esgotada. Consulte sua assinatura no MailBridge.",
		),
	).toContain("changes");
	expect(
		error(
			"Cursor inválido ou UIDVALIDITY alterado. Reinicie a busca na mesma conta e pasta com os mesmos filtros.",
		),
	).toContain("Restart the search");
	expect(
		error(
			"Envio SMTP não confirmado. Confira a caixa antes de repetir. Não reenvie automaticamente.",
		),
	).toContain("Do not resend automatically");
	expect(error("Erro privado: senha")).not.toContain("senha");
});

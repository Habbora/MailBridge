import { expect, mock, spyOn, test } from "bun:test";
import type { ImapFlow, ListResponse } from "imapflow";
import nodemailer from "nodemailer";
import * as endpoint from "../../packages/core/mail-endpoint";
import * as mail from "../../packages/core/mail";
import { enviar } from "../../packages/core/providers";
import { saveSentCopy, sentFolder } from "../../packages/core/sent-copy";

const folder = (path: string, ...flags: string[]) =>
	({ path, listed: true, flags: new Set(flags) }) as ListResponse;

test("Enviados usa o caminho exato do LIST e prioriza a marcação do servidor", () => {
	const sent = folder("INBOX.Saída", "\\sEnT");
	expect(sentFolder([folder("Sent"), sent])).toBe(sent.path);
	expect(
		sentFolder([
			{
				...folder("Cópias"),
				specialUse: "\\Sent",
				specialUseSource: "extension",
			},
		]),
	).toBe("Cópias");
	for (const name of [
		"Sent",
		"Sent Mail",
		"Sent Items",
		"Enviados",
		"Itens enviados",
		"Mensagens enviadas",
		"Elementos enviados",
	]) {
		expect(sentFolder([folder(name)])).toBe(name);
		expect(sentFolder([folder("INBOX." + name)], "INBOX.")).toBe(
			"INBOX." + name,
		);
	}
});

test("não grava em destinos ambíguos, ocultos ou incompatíveis", () => {
	const sent = folder("Enviados", "\\Sent");
	expect(sentFolder([sent], "INBOX.")).toBeUndefined();
	for (const list of [
		[],
		[folder("Sent"), folder("Enviados")],
		[sent, folder("Enviados", "\\Archive")],
		[sent, folder("Saída", "\\Sent")],
		[folder("Arquivo/Sent")],
		[folder("Sent", "\\Archive")],
		[folder("Saída", "\\Sent", "\\Trash")],
		[folder("INBOX", "\\Sent")],
		[folder("Trash/Sent", "\\Sent")],
		[folder("MBVault-private", "\\Sent")],
		[folder("Saída", "\\Sent", "\\Noselect"), folder("Sent")],
		[{ ...sent, listed: false }],
	])
		expect(sentFolder(list)).toBeUndefined();
});

const account = {
	email: "sender@example.org",
	host: "imap.example.org",
	smtp: "smtp.example.org",
	porta: 587,
	senha: "test-only",
};
const draft = {
	para: "dest@example.org",
	assunto: "Resposta",
	texto: "Mensagem\n\nRodape",
	referencia: "<original@example.org>",
	attachments: [
		{
			filename: "doc.pdf",
			content: Buffer.from("%PDF-1.4\n%%EOF"),
			contentType: "application/pdf",
		},
	],
};

function transports() {
	const path = "INBOX.Enviados";
	const release = mock(() => {});
	const imap = {
		namespace: { prefix: "INBOX." },
		namespaces: { shared: [] as { prefix: string }[] },
		connect: mock(async () => {}),
		list: mock(async () => [folder(path)]),
		getMailboxLock: mock(async () => ({ release })),
		mailbox: { path, readOnly: true, uidValidity: 7n },
		search: mock(async (): Promise<number[] | false> => []),
		append: mock(async (_path: string, _raw: Buffer, _flags: string[]) => ({
			destination: path,
			uidValidity: 7n,
		})),
		close: mock(() => {}),
	};
	const makeImap = spyOn(mail, "imapClient").mockResolvedValue(
		imap as unknown as ImapFlow,
	);
	const smtp = {
		sendMail: mock(async (_mail: { raw: Buffer }) => {}),
		close: mock(() => {}),
	};
	const server = spyOn(endpoint, "mailEndpoint").mockResolvedValue({
		host: "127.0.0.1",
		servername: account.smtp,
	});
	const makeSmtp = spyOn(nodemailer, "createTransport").mockImplementation(
		(() => smtp) as unknown as typeof nodemailer.createTransport,
	);
	return {
		path,
		imap,
		smtp,
		release,
		makeImap,
		restore() {
			makeImap.mockRestore();
			makeSmtp.mockRestore();
			server.mockRestore();
		},
	};
}

test("após SMTP grava o mesmo MIME com anexo, referência, rodapé e marca de leitura", async () => {
	const { path, imap, smtp, release, makeImap, restore } = transports();
	try {
		expect(await enviar(account, draft, true)).toBe("saved");
		expect(smtp.sendMail).toHaveBeenCalledTimes(1);
		expect(makeImap).toHaveBeenCalledWith(account);
		const { raw } = smtp.sendMail.mock.calls[0][0];
		const mime = raw.toString();
		expect(mime).toContain("In-Reply-To: " + draft.referencia);
		expect(mime).toContain("References: " + draft.referencia);
		expect(mime).toContain("Rodape");
		expect(mime).toContain(draft.attachments[0].content.toString("base64"));
		const id = mime.match(/^Message-ID: (<[^>]+>)/im)?.[1];
		expect(id).toBeTruthy();
		expect(imap.list).toHaveBeenCalledWith();
		expect(imap.getMailboxLock).toHaveBeenCalledWith(path, { readOnly: true });
		expect(imap.search).toHaveBeenCalledWith(
			{ header: { "Message-ID": id } },
			{ uid: true },
		);
		expect(imap.append).toHaveBeenCalledWith(path, raw, ["\\Seen"]);
		expect(release).toHaveBeenCalledTimes(1);
		expect(imap.close).toHaveBeenCalledTimes(1);
	} finally {
		restore();
	}
});

test("solicita DSN e registra aceite antes da cópia, sem pedir leitura por padrão", async () => {
	const { smtp, imap, restore } = transports();
	const delivery = {
		messageId: "<outgoing@example.org>",
		envelopeId: crypto.randomUUID(),
		trackOpens: false,
	};
	try {
		const accepted = mock(async (_at: string) => {
			expect(smtp.sendMail).toHaveBeenCalledTimes(1);
			expect(imap.append).not.toHaveBeenCalled();
		});
		expect(await enviar(account, { ...draft, delivery }, true, accepted)).toBe(
			"saved",
		);
		expect(accepted).toHaveBeenCalledTimes(1);
		expect(Date.parse(accepted.mock.calls[0][0])).toBeGreaterThan(0);
		const options = smtp.sendMail.mock.calls[0][0];
		expect(options).toMatchObject({
			dsn: {
				id: delivery.envelopeId,
				return: "headers",
				notify: ["success", "failure", "delay"],
				recipient: draft.para,
			},
		});
		const raw = options.raw.toString();
		expect(raw).toContain("Message-ID: " + delivery.messageId);
		expect(raw).not.toContain("Disposition-Notification-To");
		expect(raw).not.toContain("text/html");
		expect(imap.search).toHaveBeenCalledWith(
			{ header: { "Message-ID": delivery.messageId } },
			{ uid: true },
		);
		delivery.trackOpens = true;
		await enviar(account, { ...draft, delivery }, true);
		const receipt = smtp.sendMail.mock.calls[1][0].raw.toString();
		expect(receipt).toContain("Disposition-Notification-To: " + account.email);
		expect(receipt).not.toContain("text/html");
		expect(receipt).not.toContain("/api/open/");
		const copy = imap.append.mock.calls[1][1].toString();
		expect(copy).toContain("Message-ID: " + delivery.messageId);
		expect(copy).toContain(draft.attachments[0].content.toString("base64"));
		expect(copy).not.toContain("Disposition-Notification-To");
		expect(copy).not.toContain("/api/open/");
	} finally {
		restore();
	}
});

test("não duplica uma mensagem já arquivada nem a cópia automática do provedor", async () => {
	const { imap, restore } = transports();
	try {
		imap.search.mockResolvedValueOnce([42]);
		expect(await enviar(account, draft, true)).toBe("existing");
		for (const smtp of ["SMTP.GMAIL.COM", "smtp.office365.com"])
			expect(await enviar({ ...account, smtp }, draft, true)).toBe(
				"unconfirmed",
			);
		expect(imap.append).not.toHaveBeenCalled();
	} finally {
		restore();
	}
});

test("aviso sem cópia e falha de SMTP nunca iniciam IMAP", async () => {
	const { smtp, makeImap, restore } = transports();
	try {
		expect(await enviar(account, draft)).toBeUndefined();
		smtp.sendMail.mockRejectedValueOnce(Error("SMTP"));
		await expect(enviar(account, draft, true)).rejects.toThrow("SMTP");
		expect(makeImap).not.toHaveBeenCalled();
	} finally {
		restore();
	}
});

test("não consulta nem grava uma pasta de enviados compartilhada", async () => {
	const { imap, restore } = transports();
	try {
		imap.namespaces.shared.push({ prefix: "INBOX.Shared." });
		imap.list.mockResolvedValueOnce([folder("INBOX.Shared.Sent", "\\Sent")]);
		expect(await enviar(account, draft, true)).toBe("unconfirmed");
		expect(imap.getMailboxLock).not.toHaveBeenCalled();
		expect(imap.append).not.toHaveBeenCalled();
	} finally {
		restore();
	}
});

test("falha após aceite SMTP preserva o envio sem repetir APPEND ou expor diagnóstico", async () => {
	const { imap, smtp, restore } = transports();
	try {
		imap.search.mockResolvedValueOnce(false);
		imap.append.mockRejectedValueOnce(Error("private IMAP diagnostic"));
		imap.append.mockResolvedValueOnce({
			destination: "INBOX.Enviados",
			uidValidity: 8n,
		});
		for (let i = 0; i < 3; i++)
			expect(await enviar(account, draft, true)).toBe("unconfirmed");
		expect(smtp.sendMail).toHaveBeenCalledTimes(3);
		expect(imap.close).toHaveBeenCalledTimes(3);
		expect(imap.append).toHaveBeenCalledTimes(2);
	} finally {
		restore();
	}
});

test("tempo limite fecha IMAP e impede gravação tardia", async () => {
	const { imap, restore } = transports();
	try {
		const { promise, resolve } = Promise.withResolvers<number[]>();
		imap.search.mockReturnValueOnce(promise);
		expect(
			await saveSentCopy(account, Buffer.from("x"), "<id@example.org>", 10),
		).toBe("unconfirmed");
		expect(imap.close).toHaveBeenCalledTimes(1);
		resolve([]);
		await Promise.resolve();
		expect(imap.append).not.toHaveBeenCalled();
	} finally {
		restore();
	}
});

test("resolução do servidor depois do prazo não abre conexão", async () => {
	const { imap, makeImap, restore } = transports();
	try {
		const { promise, resolve } = Promise.withResolvers<ImapFlow>();
		makeImap.mockReturnValueOnce(promise);
		expect(
			await saveSentCopy(account, Buffer.from("x"), "<id@example.org>", 10),
		).toBe("unconfirmed");
		resolve(imap as unknown as ImapFlow);
		await Promise.resolve();
		expect(imap.close).toHaveBeenCalledTimes(1);
		expect(imap.connect).not.toHaveBeenCalled();
	} finally {
		restore();
	}
});

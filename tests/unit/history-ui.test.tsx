import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { History } from "../../apps/web/History";
import type { SendHistory } from "../../packages/core/models";

const entry: SendHistory = {
	quando: "2026-12-22T10:00:00Z",
	agente: "Financeiro",
	conta: "financeiro@example.org",
	para: "cliente@example.org",
	assunto: "Fatura <123>",
	aprovado: false,
	ok: true,
};

function render(envios: SendHistory[]) {
	return renderToStaticMarkup(
		<History
			envios={envios}
			historico={[{ ...entry, acao: "listar_pastas" }]}
		/>,
	);
}

test("atividade mantém as operações e separa aceite SMTP de cópia no webmail", () => {
	const html = render([
		{ ...entry, sentCopy: "unconfirmed", aprovado: true, resposta: true },
	]);
	expect(html).toContain("Histórico de envios");
	expect(html).toContain("Listar pastas");
	expect(html).toContain("Fatura &lt;123&gt;");
	expect(html).toContain("cliente@example.org");
	expect(html).toContain("Financeiro");
	expect(html).toContain("Envio com aprovação");
	expect(html).toContain("Resposta");
	expect(html).toContain("Aceito pelo SMTP");
	expect(html).toContain("Cópia em Enviados não confirmada");
	expect(html).not.toContain("Envio não confirmado");
});

test("o painel diferencia cópia salva, cópia existente e histórico anterior", () => {
	const html = render([
		{ ...entry, sentCopy: "saved" },
		{ ...entry, sentCopy: "existing", assunto: "" },
		{ ...entry, para: undefined, assunto: undefined },
	]);
	expect(html).toContain("Envio direto");
	expect(html).toContain("Cópia salva em Enviados");
	expect(html).toContain("Cópia já existente em Enviados");
	expect(html).toContain("Sem assunto");
	expect(html).toContain("Assunto não registrado");
	expect(html).toContain("Sem registro da cópia");
});

test("um envio incerto não comprova aceite nem cópia em Enviados", () => {
	const html = render([{ ...entry, ok: false }]);
	expect(html).toContain("Envio não confirmado");
	expect(html).not.toContain("Aceito pelo SMTP");
	expect(html).not.toContain("Cópia salva");
	expect(render([])).toContain("Nenhum envio registrado.");
});

test("a linha do tempo mostra sinais independentes com os horários dos eventos", () => {
	const html = render([
		{
			...entry,
			id: "envio-123",
			trackOpens: true,
			sentCopy: "saved",
			sentCopyAt: "2026-12-22T10:00:05Z",
			events: [
				{ type: "replied", at: "2026-12-22T14:00:00Z" },
				{ type: "delivered", at: "2026-12-22T12:00:00Z" },
				{ type: "delayed", at: "2026-12-22T11:00:00Z" },
				{ type: "opened", at: "2026-12-22T12:00:45Z" },
				{ type: "displayed", at: "2026-12-22T13:00:00Z" },
			],
		},
	]);
	expect(html).toContain("Entrega informada");
	expect(html).toContain("Sinal de abertura");
	expect(html).toContain("Resposta recebida");
	expect(html).toContain("Esse sinal não comprova leitura.");
	expect(html).toContain("envio-123");
	const timeline = html.slice(html.indexOf("Linha do tempo"));
	expect(timeline).toContain("O MailBridge salvou a cópia no webmail.");
	expect(timeline).toContain("A imagem de rastreamento foi carregada.");
	expect(timeline).toContain(
		"Confirmação de exibição recebida por e-mail (MDN).",
	);
	expect(timeline).toContain("Resposta detectada na INBOX.");
	expect(
		[...timeline.matchAll(/<time[^>]+datetime="([^"]+)"/gi)].map((m) => m[1]),
	).toEqual([
		entry.quando,
		"2026-12-22T10:00:05Z",
		"2026-12-22T11:00:00Z",
		"2026-12-22T12:00:00Z",
		"2026-12-22T12:00:45Z",
		"2026-12-22T13:00:00Z",
		"2026-12-22T14:00:00Z",
	]);
});

test("a devolução e o envio de uma resposta não indicam leitura nem resposta recebida", () => {
	const html = render([
		{
			...entry,
			resposta: true,
			events: [{ type: "failed", at: "2026-12-22T10:01:00Z" }],
		},
	]);
	expect(html).toContain("Devolvido");
	expect(html).toContain("Aviso de devolução recebido.");
	expect(html).not.toContain("Sinal de abertura");
	expect(html).not.toContain("Resposta recebida");
});

import {
	CircleCheck,
	Eye,
	Reply,
	Search,
	Send,
	TriangleAlert,
} from "lucide-react";
import { useState } from "react";
import { Button } from "./components/ui/button";
import { t } from "./i18n";
import type { DashboardState, SendHistory } from "../../packages/core/models";
import {
	deliveryStatus,
	deliveryTimeline,
	type DeliveryTimelineEvent,
} from "../../packages/core/delivery-status";
import { date } from "./lib/api";
import { changes, isChange } from "../../packages/core/tools";
const labels = new Map([
	["recusado", t("Proposta recusada")],
	["contas", t("Listar contas")],
	["listar_pastas", t("Listar pastas")],
	["status", t("Verificar estado da caixa")],
	["listar", t("Listar mensagens")],
	["buscar", t("Buscar mensagens")],
	["ler", t("Ler mensagem")],
	["anexos", t("Listar anexos")],
	["baixar", t("Baixar anexo")],
	["propor_resposta", t("Propor resposta")],
	["propor_envio", t("Propor envio")],
	["listar_envios", t("Consultar histórico de envios")],
	["estado_proposta", t("Consultar status da proposta")],
	["SMTP", t("Envio com aprovação")],
	["enviar_email", t("Enviar e-mail")],
	["responder_email", t("Responder e-mail")],
	["listar_provedores", t("Listar provedores")],
	["criar_provedor", t("Criar provedor")],
	["iniciar_cadastro_conta", t("Iniciar cadastro de conta")],
	["consultar_cadastro", t("Consultar cadastro de conta")],
	["Aviso de conexão", t("Aviso de conexão")],
]);
function activity(action: string) {
	return isChange(action) ? t(changes[action]) : (labels.get(action) ?? action);
}
const batchSize = 5;
const copyLabels = {
	saved: t("Cópia salva em Enviados"),
	existing: t("Cópia já existente em Enviados"),
	unconfirmed: t("Cópia em Enviados não confirmada"),
};
const eventLabels: Record<DeliveryTimelineEvent["type"], string> = {
	accepted: t("O servidor SMTP aceitou a mensagem."),
	rejected: t("O servidor SMTP recusou o envio."),
	unconfirmed: t("O servidor SMTP não confirmou o envio."),
	sent_copy_saved: t("O MailBridge salvou a cópia no webmail."),
	sent_copy_existing: t("O MailBridge encontrou a cópia no webmail."),
	sent_copy_unconfirmed: t(
		"O MailBridge não conseguiu confirmar a cópia no webmail.",
	),
	delivered: t("O provedor informou a entrega."),
	delayed: t("O provedor informou atraso na entrega."),
	failed: t("Aviso de devolução recebido."),
	replied: t("Resposta detectada na INBOX."),
	displayed: t("Confirmação de exibição recebida por e-mail (MDN)."),
	opened: t("A imagem de rastreamento foi carregada."),
};

function Timeline({ item }: { item: SendHistory }) {
	return (
		<details className="text-xs">
			<summary className="my-0 cursor-pointer py-3 sm:py-2 font-medium text-teal-800 hover:underline">
				{t("Linha do tempo")}
			</summary>
			<div className="rounded-lg bg-slate-50 p-3 space-y-3">
				<ol className="ml-1 border-l border-slate-300">
					{deliveryTimeline(item).map(({ type, at }, index) => (
						<li
							key={index}
							className="relative flex flex-wrap items-baseline gap-x-4 gap-y-1 pb-3 pl-4 last:pb-0"
						>
							<span className="absolute -left-1 top-1 size-2 rounded-full bg-teal-700" />
							<time className="tabular-nums text-slate-600" dateTime={at}>
								{date(at)}
							</time>
							<span>{eventLabels[type]}</span>
						</li>
					))}
				</ol>
				{item.trackOpens && (
					<p className="text-slate-600">
						{t(
							"Imagens podem ser bloqueadas ou carregadas automaticamente, inclusive na cópia em Enviados. Esse sinal não comprova leitura.",
						)}
					</p>
				)}
				{item.id && (
					<p className="text-slate-600">
						{t("ID do envio")} <code className="select-all">{item.id}</code>
					</p>
				)}
			</div>
		</details>
	);
}

const statusLabels = {
	accepted: t("Aceito pelo SMTP"),
	unconfirmed: t("Envio não confirmado"),
	delivered: t("Entrega informada"),
	delayed: t("Entrega em atraso"),
	failed: t("Devolvido"),
};

function SentMessage({ item }: { item: SendHistory }) {
	const {
		quando,
		agente,
		conta,
		para,
		assunto,
		aprovado,
		resposta,
		ok,
		sentCopy,
	} = item;
	const { status, openSignal, replied } = deliveryStatus(item);
	const issue =
		status === "unconfirmed" || status === "failed" || status === "delayed";
	const Icon = issue ? TriangleAlert : CircleCheck;
	return (
		<li className="space-y-1.5 py-4 last:pb-0 wrap-anywhere">
			<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
				<bdi className="font-semibold">
					{assunto === undefined
						? t("Assunto não registrado")
						: assunto.trim() || t("Sem assunto")}
				</bdi>
				<time
					dateTime={quando}
					className="text-xs text-slate-500 tabular-nums sm:ml-auto"
				>
					{date(quando)}
				</time>
			</div>
			<div className="flex flex-wrap gap-x-4 gap-y-1">
				<span>
					{t("De")} <bdi>{conta}</bdi>
				</span>
				{para && (
					<span>
						{t("Para")} <bdi>{para}</bdi>
					</span>
				)}
			</div>
			<p className="text-xs text-slate-600">
				{t("Agente")} <bdi>{agente}</bdi> ·{" "}
				{aprovado ? t("Envio com aprovação") : t("Envio direto")}
				{resposta && <> · {t("Resposta")}</>}
			</p>
			<div className="flex flex-wrap items-center gap-2 text-xs font-medium">
				<span
					className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${issue ? "bg-amber-50 text-amber-900" : "bg-teal-50 text-teal-800"}`}
				>
					<Icon aria-hidden="true" size={14} />
					{item.smtpRejected ? t("Recusado pelo SMTP") : statusLabels[status]}
				</span>
				{openSignal && (
					<span className="inline-flex items-center gap-1 text-sky-800">
						<Eye aria-hidden="true" size={14} />
						{t("Sinal de abertura")}
					</span>
				)}
				{replied && (
					<span className="inline-flex items-center gap-1 text-teal-800">
						<Reply aria-hidden="true" size={14} />
						{t("Resposta recebida")}
					</span>
				)}
				{ok && (
					<span
						className={
							sentCopy === "unconfirmed" ? "text-amber-800" : "text-slate-600"
						}
					>
						{sentCopy ? copyLabels[sentCopy] : t("Sem registro da cópia")}
					</span>
				)}
			</div>
			{(item.id || item.events || item.sentCopyAt) && <Timeline item={item} />}
		</li>
	);
}

function matchesStatus(item: SendHistory, filter: string) {
	if (!filter) return true;
	const { status, openSignal, replied } = deliveryStatus(item);
	if (filter === "opened") return openSignal;
	if (filter === "replied") return replied;
	if (filter === "unanswered")
		return (
			item.ok && !!(item.id || item.events) && status !== "failed" && !replied
		);
	return status === filter;
}

function SentMessages({ envios }: { envios: SendHistory[] }) {
	const [search, setSearch] = useState("");
	const [filter, setFilter] = useState("");
	const [limit, setLimit] = useState(batchSize);
	const term = search.trim().toLowerCase();
	const filtered = envios.filter(
		(item) =>
			matchesStatus(item, filter) &&
			[item.conta, item.para, item.assunto, item.agente, item.id].some(
				(value) => value?.toLowerCase().includes(term),
			),
	);
	return (
		<section className="card" aria-labelledby="historico-envios">
			<h2 id="historico-envios" className="flex items-center gap-2">
				<Send aria-hidden="true" size={20} className="shrink-0 text-teal-700" />
				{t("Histórico de envios")}
			</h2>
			<p className="mt-1 text-slate-600">
				{t(
					"Até 500 envios pelo MailBridge em horário local. O aceite pelo SMTP não garante a entrega ao destinatário.",
				)}
			</p>
			<p className="mt-1 text-slate-600">
				{t(
					"O MailBridge identifica respostas e avisos de entrega, atraso ou devolução na INBOX.",
				)}
			</p>
			{envios.length > 0 && (
				<div className="mt-4 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
					<label className="relative">
						<Search
							aria-hidden="true"
							size={16}
							className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
						/>
						<input
							type="search"
							aria-label={t("Buscar no histórico de envios")}
							placeholder={t("E-mail, assunto ou agente")}
							className="pl-9!"
							autoCapitalize="none"
							autoCorrect="off"
							value={search}
							onChange={(event) => {
								setSearch(event.target.value);
								setLimit(batchSize);
							}}
						/>
					</label>
					<select
						aria-label={t("Filtrar envios por status")}
						value={filter}
						onChange={(event) => {
							setFilter(event.target.value);
							setLimit(batchSize);
						}}
					>
						<option value="">{t("Todos os status")}</option>
						<option value="unanswered">{t("Sem resposta detectada")}</option>
						<option value="replied">{t("Com resposta")}</option>
						<option value="opened">{t("Com sinal de abertura")}</option>
						<option value="accepted">{t("Só aceite SMTP")}</option>
						<option value="delivered">{t("Entregues")}</option>
						<option value="delayed">{t("Em atraso")}</option>
						<option value="failed">{t("Recusados ou devolvidos")}</option>
						<option value="unconfirmed">{t("Envios não confirmados")}</option>
					</select>
				</div>
			)}
			{!filtered.length ? (
				<p className="mt-4 text-slate-500">
					{envios.length
						? t("Nenhum envio corresponde à busca.")
						: t("Nenhum envio registrado.")}
				</p>
			) : (
				<ol className="divide-y divide-slate-100">
					{filtered.slice(0, limit).map((item, index) => (
						<SentMessage key={item.id ?? item.quando + index} item={item} />
					))}
				</ol>
			)}
			{filtered.length > limit && (
				<Button
					variant="outline"
					className="mt-4 w-full"
					onClick={() => setLimit(limit + batchSize)}
				>
					{t("Mostrar mais envios")}
				</Button>
			)}
		</section>
	);
}

export function History({
	historico,
	envios = [],
}: Pick<DashboardState, "historico" | "envios">) {
	return (
		<>
			<SentMessages envios={envios} />
			<Operations historico={historico} />
		</>
	);
}

function Operations({ historico }: Pick<DashboardState, "historico">) {
	return (
		<section className="card">
			<h2>{t("Últimas operações")}</h2>
			{!historico.length && (
				<p className="mt-4">{t("Sem operações registradas.")}</p>
			)}
			{historico.map((h, i) => (
				<div key={i} className="row max-sm:gap-y-1">
					<small className="max-sm:order-first">{date(h.quando)}</small>
					<b className="max-sm:basis-full">{h.agente}</b>
					<span className="max-sm:basis-full">{activity(h.acao)}</span>
					{h.conta}
					<span className="ml-auto max-sm:order-first">
						{h.ok ? "OK" : t("Falha")}
					</span>
				</div>
			))}
		</section>
	);
}

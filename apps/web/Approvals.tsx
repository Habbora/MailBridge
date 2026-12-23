import { t, locale } from "./i18n";
import { Button } from "./components/ui/button";
import type { DashboardState, ImapProposal } from "../../packages/core/models";
import { changes } from "../../packages/core/tools";
import type { Controls } from "./useDashboard";

function MailboxChange({
	item,
	controls,
}: {
	item: ImapProposal;
	controls: Controls;
}) {
	const { id, operacao, dados, previa } = item;
	const title = t(changes[operacao]);
	const { run, busy } = controls;
	const messages = previa.mensagens ?? [];
	return (
		<>
			<h3 className="text-base font-semibold">{title}</h3>
			{item.virtual &&
				(dados.destino === "Lixeira" || dados.pasta === "Lixeira") && (
					<p className="bg-teal-50 p-2 rounded-lg">
						{t("Lixeira virtual desta autorização no webmail")} ·{" "}
						<code className="break-all">{item.virtual}</code>
					</p>
				)}
			<p>
				{t("Pasta")} <b>{dados.pasta}</b>
				{previa.uidValidity && (
					<small> · UIDVALIDITY {previa.uidValidity}</small>
				)}
			</p>
			{dados.destino && (
				<p>
					{operacao === "editar_rascunho"
						? t("Mover versão anterior para") + " "
						: t("Destino") + " "}
					<b>{dados.destino}</b>
					{previa.destinoUidValidity ? (
						<small> · UIDVALIDITY {previa.destinoUidValidity}</small>
					) : (
						<small> · {t("A pasta será criada ao aprovar")}</small>
					)}
				</p>
			)}
			{messages.length > 0 && (
				<>
					<b>
						{messages.length === 1
							? t("1 mensagem")
							: t("{count} mensagens", {
									count: messages.length.toLocaleString(locale),
								})}
					</b>
					<ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3">
						{messages.map((m) => (
							<li key={m.uid} className="py-2">
								<small>
									UID {m.uid} · {m.de.join(", ") || t("Remetente indisponível")}
								</small>
								<p>{m.assunto || t("Sem assunto")}</p>
							</li>
						))}
					</ul>
				</>
			)}
			{dados.texto && (
				<div className="rounded-xl bg-slate-50 p-3 space-y-2">
					<b>{t("Rascunho sem envio")}</b>
					<p>{t("Para {email}", { email: dados.para ?? "" })}</p>
					<p>{dados.assunto}</p>
					<p className="whitespace-pre-wrap">{dados.texto}</p>
				</div>
			)}
			<div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
				<Button
					disabled={busy}
					onClick={() =>
						confirm(t("{action} nesta caixa?", { action: title })) &&
						run("decidir", { id, operacao, aprovar: true })
					}
				>
					{title}
				</Button>
				<Button
					variant="destructive"
					disabled={busy}
					onClick={() => run("decidir", { id, aprovar: false })}
				>
					{t("Recusar proposta")}
				</Button>
			</div>
		</>
	);
}

export function Approvals({
	data,
	controls,
}: {
	data: DashboardState;
	controls: Controls;
}) {
	const { contas, agentes, fila } = data;
	const { busy, run } = controls;
	const accounts = new Map(contas.map((c) => [c.id, c]));
	return (
		<section className="card">
			<h2>{t("Propostas para aprovação")}</h2>
			{!fila.length && (
				<p className="mt-4">{t("Nenhuma proposta pendente.")}</p>
			)}
			{fila.map((draft) => (
				<article
					className="border-t border-slate-200 mt-4 pt-4 space-y-3 wrap-anywhere"
					key={draft.id}
				>
					{draft.filesInfo?.map((f) => (
						<p key={f.id}>
							<bdi>{f.filename}</bdi> · {f.contentType} · {f.size} bytes{" "}
							<small>SHA-256 {f.sha256}</small>
						</p>
					))}
					<small>
						{agentes.find((a) => a.id === draft.agente)?.nome} ·{" "}
						{accounts.get(draft.conta)?.email}
						{!("operacao" in draft) &&
							" " +
								t("via {server}", {
									server: accounts.get(draft.conta)?.smtp ?? "SMTP",
								})}
					</small>
					{"operacao" in draft ? (
						<MailboxChange item={draft} controls={controls} />
					) : (
						<>
							<h2>{t("Para {email}", { email: draft.para })}</h2>
							<b>{draft.assunto}</b>
							<p className="whitespace-pre-wrap py-3">{draft.texto}</p>
							{accounts.get(draft.conta)?.trackOpens && (
								<p className="rounded-lg bg-teal-50 p-3 text-teal-900">
									{t(
										"O acompanhamento de aberturas está ativo nesta caixa. Você pode desativá-lo em Contas antes de aprovar.",
									)}
								</p>
							)}
							<label className="block py-2">
								{t("Anexar arquivo")}
								<input
									type="file"
									disabled={busy}
									className="block max-w-full py-2 file:cursor-pointer file:rounded file:bg-slate-100 file:p-2"
									onChange={(e) => {
										const file = e.currentTarget.files?.[0];
										e.currentTarget.value = "";
										if (file)
											void run("anexar", {
												id: draft.id,
												conta: draft.conta,
												file,
											});
									}}
								/>
							</label>
							<div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
								<Button
									disabled={busy}
									onClick={() =>
										confirm(
											t("Enviar agora para {email}?", { email: draft.para }),
										) && run("decidir", { id: draft.id, aprovar: true })
									}
								>
									{t("Aprovar e enviar")}
								</Button>
								<Button
									variant="destructive"
									disabled={busy}
									onClick={() =>
										run("decidir", { id: draft.id, aprovar: false })
									}
								>
									{t("Descartar")}
								</Button>
							</div>
						</>
					)}
				</article>
			))}
		</section>
	);
}

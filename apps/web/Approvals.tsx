import { t, locale } from "./i18n";
import { Button } from "./components/ui/button";
import type {
	BoxPermissions,
	DashboardState,
	ImapProposal,
} from "../../packages/core/models";
import { changes } from "../../packages/core/tools";
import type { Controls } from "./useDashboard";

function FolderGrant({ rights }: { rights: BoxPermissions }) {
	const actions = [
		t("Consultar totais, assuntos e remetentes"),
		rights.ler && t("Ler corpo das mensagens"),
		rights.anexos && t("Listar e baixar anexos"),
		rights.autoMover
			? t("Mover entre pastas sem aprovação")
			: t("Mover mensagens com aprovação"),
		rights.apagar &&
			(rights.autoApagar
				? t("Mover para a lixeira sem aprovação")
				: t("Mover para a lixeira com aprovação")),
		rights.restaurar && t("Restaurar mensagens"),
		rights.enviar &&
			(rights.autoEnviar
				? t("Enviar sem aprovação")
				: t("Propor envios e respostas")),
	];
	return (
		<div className="rounded-lg bg-amber-50 p-3 text-amber-950">
			<p>
				{t("Ao criar esta pasta, você concede ao agente os seguintes acessos")}
			</p>
			<ul className="mt-1 list-disc pl-5">
				{actions.map((action) => action && <li key={action}>{action}</li>)}
			</ul>
		</div>
	);
}

function MailboxChange({
	item,
	rights,
	controls,
}: {
	item: ImapProposal;
	rights?: BoxPermissions;
	controls: Controls;
}) {
	const { id, operacao, dados, previa } = item;
	const title = t(changes[operacao]);
	const grant = operacao === "criar_pasta" && item.autorizarPasta;
	const action = grant ? t("Criar e autorizar esta pasta") : title;
	const canGrant = rights?.organizar && rights.criarPastas === "aprovacao";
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
				{t("Pasta")}{" "}
				<b>
					<bdi className="whitespace-pre-wrap">{dados.pasta}</bdi>
				</b>
				{previa.uidValidity && (
					<small> · UIDVALIDITY {previa.uidValidity}</small>
				)}
			</p>
			{grant &&
				(canGrant && rights ? (
					<FolderGrant rights={rights} />
				) : (
					<p role="alert">
						{t(
							"Não foi possível verificar os acessos do agente. Atualize o painel.",
						)}
					</p>
				))}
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
					disabled={busy || (grant && !canGrant)}
					onClick={() =>
						confirm(t("{action} nesta caixa?", { action })) &&
						run("decidir", {
							id,
							operacao,
							aprovar: true,
							...(grant && { autorizarPasta: true }),
						})
					}
				>
					{action}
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
	const agents = new Map(agentes.map((a) => [a.id, a]));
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
						<bdi>{agents.get(draft.agente)?.nome}</bdi> · ID{" "}
						{draft.agente.slice(0, 8)} · {accounts.get(draft.conta)?.email}
						{!("operacao" in draft) &&
							" " +
								t("via {server}", {
									server: accounts.get(draft.conta)?.smtp ?? "SMTP",
								})}
					</small>
					{"operacao" in draft ? (
						<MailboxChange
							item={draft}
							rights={agents.get(draft.agente)?.permissoes?.[draft.conta]}
							controls={controls}
						/>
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

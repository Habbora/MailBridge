import { t } from "./i18n";
import { BoxEditor, creationSummary, envelopes } from "./BoxPermissions";
import { Button } from "./components/ui/button";
import type {
	BoxPermissions,
	DashboardState,
} from "../../packages/core/models";
import type { Controls } from "./useDashboard";
import { ShieldCheck } from "lucide-react";
import { ChatGPTSetup, PluginDownload } from "./ChatGPTSetup";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, date } from "./lib/api";
import {
	authorizedRoles,
	FolderAccess,
	FolderRoleSummary,
} from "./FolderAccess";

type AuthorizedAgent = DashboardState["agentes"][number];

function authorizationInfo(agent: AuthorizedAgent) {
	const { autorizadoEm, primeiroUsoEm, ultimoUsoEm, origemAutorizacao } = agent;
	const dates: { label: string; at?: string }[] = [
		{
			label: autorizadoEm
				? t("Autorizado em")
				: t("Data de autorização indisponível"),
			at: autorizadoEm,
		},
	];
	if (
		!autorizadoEm &&
		primeiroUsoEm &&
		ultimoUsoEm &&
		date(primeiroUsoEm) !== date(ultimoUsoEm)
	)
		dates.push({ label: t("Primeiro uso no histórico"), at: primeiroUsoEm });
	dates.push({
		label: ultimoUsoEm
			? t("Último uso registrado")
			: t("Sem uso no histórico recente"),
		at: ultimoUsoEm,
	});
	return {
		id: "ID " + agent.id.slice(0, 8),
		source:
			origemAutorizacao === "oauth"
				? "OAuth"
				: origemAutorizacao === "token"
					? t("Token manual")
					: undefined,
		dates,
	};
}

function AgentIdentity({ agent }: { agent: AuthorizedAgent }) {
	const { id, source, dates } = authorizationInfo(agent);
	return (
		<header className="mb-2">
			<h3
				className="flex flex-wrap items-center gap-2"
				id={"agent-" + agent.id}
			>
				<bdi className="font-semibold text-base">{agent.nome}</bdi>
				<code className="rounded-md bg-slate-100 px-2 py-1 text-xs text-slate-700">
					{id}
				</code>
				{source && (
					<span className="text-xs font-medium text-teal-800">{source}</span>
				)}
			</h3>
			<div className="mt-2 grid gap-1 text-xs leading-5 text-slate-600">
				{dates.map(({ label, at }) => (
					<p key={label} className="flex flex-wrap gap-x-2">
						<span>{label}</span>
						{at && (
							<time
								className="font-medium tabular-nums text-slate-800"
								dateTime={at}
							>
								{date(at)}
							</time>
						)}
					</p>
				))}
			</div>
		</header>
	);
}

function revokePrompt(agent: AuthorizedAgent) {
	const { id, source, dates } = authorizationInfo(agent);
	return [
		t("Revogar o acesso deste agente?"),
		"",
		[id, source, agent.nome].filter(Boolean).join(" · "),
		...dates.map(({ label, at }) => (at ? label + " " + date(at) : label)),
		"",
		t("As propostas pendentes deste agente também serão removidas."),
	].join("\n");
}

function automaticActions(p: BoxPermissions) {
	return [
		p.organizar &&
			p.criarPastas === "automatica" &&
			creationSummary(p.criarPastas),
		p.autoMover && t("Mover entre pastas sem aprovação"),
		p.autoApagar && t("Mover para a lixeira sem aprovação"),
		p.autoEnviar && t("Enviar sem aprovação"),
	].filter((action): action is string => !!action);
}
export function Agents({
	data,
	controls,
	ticket,
}: {
	data: DashboardState;
	controls: Controls;
	ticket?: string;
}) {
	const { contas, agentes } = data;
	const { busy, run, agent, remove, notify } = controls;
	const selected = agent.watch("contas");
	const permissions = agent.watch("permissoes");
	const manager = agent.watch("gerenciar");
	const client = useQueryClient();
	const email = (id: string) => contas.find((c) => c.id === id)?.email;
	const endpoint = location.origin + "/mcp";
	async function copy(value: string) {
		try {
			await navigator.clipboard.writeText(value);
			notify(t("Copiado para a área de transferência."));
		} catch {
			window.prompt(t("Selecione e copie o texto"), value);
		}
	}
	const preview = useQuery<{ name: string; local: boolean; origin: string }>({
		queryKey: ["oauth", ticket],
		queryFn: () => api("oauth/preview", { ticket }),
		enabled: !!ticket,
		retry: false,
		refetchOnWindowFocus: false,
	});
	if (ticket && !preview.data)
		return (
			<p role="status">
				{preview.error?.message || t("Verificando aplicativo…")}
			</p>
		);
	const appName = preview.data?.name;
	return (
		<div
			className={
				ticket
					? ""
					: "grid xl:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start"
			}
		>
			{!ticket && (
				<div className="min-w-0 space-y-5">
					<ChatGPTSetup endpoint={endpoint} hasMailbox={contas.length > 0} />
					<details className="card">
						<summary className="cursor-pointer font-medium">
							{t("MCP personalizado · Codex e outros agentes")}
						</summary>
						<div className="mt-3 grid gap-3 text-sm">
							<p>
								{t(
									"Escolha HTTP Streamable com OAuth. Cole a URL acima e deixe o token e os cabeçalhos vazios. Clientes locais com registro dinâmico podem abrir a autorização no navegador.",
								)}
							</p>
							<p>
								{t(
									"Para o Codex, adicione o servidor e faça login se solicitado. Se já houver um cadastro com token, remova a variável de token desse cadastro antes de entrar.",
								)}
							</p>
							<code className="break-all">
								codex mcp add mailbridge --url {endpoint}
								<br />
								codex mcp login mailbridge
							</code>
							<div className="flex flex-wrap gap-2">
								<Button
									variant="outline"
									onClick={() =>
										copy("codex mcp add mailbridge --url " + endpoint)
									}
								>
									{t("Copiar comando do Codex")}
								</Button>
								<Button
									variant="outline"
									onClick={() =>
										copy(
											JSON.stringify(
												{
													mcpServers: {
														mailbridge: {
															type: "streamable-http",
															url: endpoint,
														},
													},
												},
												null,
												2,
											),
										)
									}
								>
									{t("Copiar JSON MCP")}
								</Button>
							</div>
						</div>
					</details>
					<section className="card">
						<h2>{t("Agentes autorizados")}</h2>
						{agentes.length ? (
							<p className="mt-1 mb-3 text-xs text-slate-600">
								{t(
									"Horários locais. O histórico considera os últimos 500 eventos.",
								)}
							</p>
						) : (
							<p className="mt-3">{t("Nenhum agente autorizado.")}</p>
						)}
						{agentes.map((a) => (
							<article
								className="row items-start"
								key={a.id}
								aria-labelledby={"agent-" + a.id}
							>
								<div className="max-sm:w-full sm:flex-1 min-w-0">
									<AgentIdentity agent={a} />
									{!a.permissoes && <p>{a.contas.map(email).join(", ")}</p>}
									{a.gerenciar && (
										<p className="text-teal-700">
											{t("Gerenciador de cadastros")}
										</p>
									)}
									{!a.permissoes && (
										<small>
											{t("Envelopes")} {a.ler && t(" · Leitura")}{" "}
											{a.anexos && t(" · Anexos")}{" "}
											{a.organizar && t(" · Organização")}
											{a.organizar && " · " + creationSummary()}
											{a.rascunhos && t(" · Rascunhos")}
											{a.enviar && t(" · Propostas de envio")}
										</small>
									)}
									{a.permissoes &&
										a.contas.map((id) => {
											const p = a.permissoes![id];
											return (
												<p key={id} className="text-xs mt-1 text-slate-600">
													{email(id)} · {t("Envelopes")}{" "}
													{p.ler && t(" · Leitura")}{" "}
													{p.anexos && t(" · Anexos")}{" "}
													{p.organizar && t(" · Organização")}{" "}
													{p.organizar &&
														p.criarPastas !== "automatica" &&
														" · " + creationSummary(p.criarPastas)}
													{p.rascunhos && t(" · Rascunhos")}{" "}
													{p.apagar && t(" · Apagar")}{" "}
													{p.restaurar && t(" · Restaurar")}{" "}
													{(p.apagar || p.restaurar) &&
														(p.lixeiraVirtual
															? t(" · Lixeira virtual")
															: t(" · Lixeira real"))}{" "}
													{p.enviar && t(" · Propostas")}{" "}
													{automaticActions(p).map((action) => (
														<strong key={action} className="text-amber-800">
															{" · "}
															{action}
														</strong>
													))}
												</p>
											);
										})}
									<details className="mt-3 text-xs text-teal-800">
										<summary className="cursor-pointer">
											{t("Pastas autorizadas")}
										</summary>
										{a.contas.map((id) => (
											<p key={id}>
												{email(id)} — {(a.pastas?.[id] ?? ["INBOX"]).join(", ")}
												<FolderRoleSummary assigned={a.especiais?.[id]} />
											</p>
										))}
									</details>
								</div>
								<Button
									variant="destructive"
									className="max-sm:w-full"
									aria-describedby={"agent-" + a.id}
									disabled={busy}
									onClick={() => remove(a.id, revokePrompt(a))}
								>
									{t("Revogar")}
								</Button>
							</article>
						))}
					</section>
				</div>
			)}
			<div className="min-w-0 space-y-5">
				{!ticket && <PluginDownload />}
				<form
					className="card"
					onSubmit={agent.handleSubmit((v) => {
						if (!v.contas.length && !v.gerenciar)
							return notify(t("Selecione uma conta."));
						const pastas = Object.fromEntries(
							v.contas.map((id) => [id, v.pastas[id] ?? ["INBOX"]]),
						);
						if (Object.values(pastas).some((list) => !list.length))
							return notify(t("Escolha ao menos uma pasta por caixa."));
						const especiais: typeof v.especiais = {};
						for (const id of v.contas) {
							const roles = authorizedRoles(
								client,
								id,
								pastas[id],
								v.especiais[id],
							);
							if (roles) especiais[id] = roles;
						}
						const permissoes = Object.fromEntries(
							v.contas.map((id) => [id, v.permissoes[id] ?? envelopes]),
						);
						const automatic = v.contas.flatMap((id) => {
							const actions = automaticActions(permissoes[id]);
							return actions.length
								? [(email(id) ?? id) + " — " + actions.join(", ")]
								: [];
						});
						if (
							automatic.length &&
							!confirm(
								[
									t(
										"Permitir que o agente execute estas ações imediatamente, sem aprovação no painel?",
									),
									...automatic,
								].join("\n\n"),
							)
						)
							return;
						const consent = {
							nome: v.nome,
							contas: v.contas,
							gerenciar: v.gerenciar,
							permissoes,
							pastas,
							especiais,
						};
						if (ticket)
							run("oauth/consent", { ...consent, ticket, allow: true });
						else run("agente", consent);
					})}
				>
					{ticket ? (
						<>
							<h2>{t("Conectar a {app}", { app: appName })}</h2>
							{preview.data?.local && (
								<p
									role="alert"
									className="rounded-lg bg-amber-50 p-3 text-amber-950"
								>
									{t(
										"O nome é informado pelo aplicativo e não foi verificado. Autorize apenas se iniciou o login neste dispositivo. Retorno para {origin}.",
										{ origin: preview.data.origin },
									)}
								</p>
							)}
							<p>
								{t("Espaço")} <b>{data.name}</b>
							</p>
							<p>
								{t(
									"O aplicativo poderá consultar as caixas selecionadas e renovar o acesso até você revogá-lo em Agentes.",
								)}
							</p>
							{!contas.length && (
								<p>
									{t("Conecte uma caixa no")}{" "}
									<a href="/app" target="_blank" rel="noreferrer">
										{t("painel")}
									</a>{" "}
									{t("e atualize esta página.")}
								</p>
							)}
						</>
					) : (
						<>
							<h2>{t("Token manual")}</h2>
							<p className="text-slate-600">
								{t(
									"Use apenas em clientes que exigem um token. Para o ChatGPT, escolha OAuth.",
								)}
							</p>
							<label>
								{t("Nome do agente")}
								<input required maxLength={80} {...agent.register("nome")} />
							</label>
						</>
					)}
					<label className="check">
						<input type="checkbox" {...agent.register("gerenciar")} />
						{t("Gerenciar cadastros de caixas")}
					</label>
					<small>
						{t(
							"Permite configurar provedores e gerar links pessoais. Você escolhe o acesso a cada caixa ao conectá-la.",
						)}
					</small>
					<b>{t("Caixas permitidas")}</b>
					<small>
						{t("Inclui consulta de totais, assuntos e remetentes.")}
					</small>
					<div className="space-y-3 max-h-56 overflow-auto">
						{contas.map((c) => (
							<label className="check" key={c.id}>
								<input
									type="checkbox"
									value={c.id}
									{...agent.register("contas")}
								/>
								{c.email}
							</label>
						))}
					</div>
					{contas
						.filter((c) => selected.includes(c.id))
						.map((c) => (
							<section
								key={c.id}
								className="grid gap-3 border-t pt-4 border-slate-200"
							>
								<b className="wrap-anywhere">{c.email}</b>
								<BoxEditor
									value={permissions[c.id] ?? envelopes}
									smtp={c.smtpEnabled ?? !!c.smtp}
									onChange={(v) =>
										agent.setValue(
											("permissoes." + c.id) as `permissoes.${string}`,
											v,
										)
									}
								/>
								<FolderAccess conta={c.id} email={c.email} agent={agent} />
							</section>
						))}
					<small>
						{t(
							"Restaurar mensagens e salvar ou editar rascunhos sempre exigem aprovação no painel. Para editar um rascunho, habilite também Apagar.",
						)}
					</small>
					<Button disabled={busy || (!manager && !contas.length)}>
						<ShieldCheck />
						{ticket
							? t("Autorizar {app}", { app: appName })
							: t("Gerar token MCP")}
					</Button>
					{ticket && (
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							onClick={() => run("oauth/consent", { ticket, allow: false })}
						>
							{t("Cancelar")}
						</Button>
					)}
				</form>
			</div>
		</div>
	);
}

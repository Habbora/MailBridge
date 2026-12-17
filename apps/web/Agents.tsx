import { Button } from "./components/ui/button";
import type { DashboardState } from "../../packages/core/models";
import type { Controls } from "./useDashboard";
import { Download, ShieldCheck } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./lib/api";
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
	const email = (id: string) => contas.find((c) => c.id === id)?.email;
	const preview = useQuery<{ name: string; local: boolean; origin: string }>({
		queryKey: ["oauth", ticket],
		queryFn: () => api("oauth/preview", { ticket }),
		enabled: !!ticket,
		retry: false,
		refetchOnWindowFocus: false,
	});
	if (ticket && !preview.data)
		return (
			<p role="status">{preview.error?.message || "Verificando aplicativo…"}</p>
		);
	const appName = preview.data?.name;
	return (
		<div
			className={
				ticket ? "" : "grid xl:grid-cols-[1fr_360px] gap-5 items-start"
			}
		>
			{!ticket && (
				<section className="card">
					<h2>Agentes MCP</h2>
					<p className="mb-5 text-slate-500">{location.origin}/mcp</p>
					<div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 p-4">
						<div className="flex-1 basis-52">
							<b>MailBridge para ChatGPT</b>
							<span className="ml-2 inline-block rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700">
								v{__PLUGIN_VERSION__}
							</span>
							<p className="text-sm text-slate-500">
								No ChatGPT, clique em Conectar e autorize as caixas no
								MailBridge.
							</p>
						</div>
						<Button asChild variant="outline">
							<a
								href={`/mailbridge-plugin.zip?v=${__PLUGIN_VERSION__}`}
								download={`mailbridge-plugin-v${__PLUGIN_VERSION__}.zip`}
							>
								<Download aria-hidden="true" />
								Baixar plugin v{__PLUGIN_VERSION__} (ZIP)
							</a>
						</Button>
					</div>
					{!agentes.length && <p>Nenhum agente autorizado.</p>}
					{agentes.map((a) => (
						<div className="row" key={a.id}>
							<div className="flex-1">
								<b>{a.nome}</b>
								<p>{a.contas.map(email).join(", ")}</p>
								<small>
									Envelopes {a.ler && " · Leitura"} {a.anexos && " · Anexos"}{" "}
									{a.enviar && " · Propostas"}
								</small>
							</div>
							<Button
								variant="destructive"
								disabled={busy}
								onClick={() => remove(a)}
							>
								Revogar
							</Button>
						</div>
					))}
				</section>
			)}
			<form
				className="card"
				onSubmit={agent.handleSubmit((v) => {
					if (!v.contas.length) return notify("Selecione uma conta.");
					if (ticket) run("oauth/consent", { ...v, ticket, allow: true });
					else run("agente", v);
				})}
			>
				{ticket ? (
					<>
						<h2>Conectar a {appName}</h2>
						{preview.data?.local && (
							<p
								role="alert"
								className="rounded-lg bg-amber-50 p-3 text-amber-950"
							>
								O nome é informado pelo aplicativo e não foi verificado.
								Autorize apenas se iniciou o login neste dispositivo. Retorno
								para {preview.data.origin}.
							</p>
						)}
						<p>
							Espaço <b>{data.name}</b>
						</p>
						<p>
							O aplicativo poderá consultar as caixas selecionadas e renovar o
							acesso até você revogá-lo em Agentes. Cada envio exige sua
							aprovação no painel.
						</p>
						{!contas.length && (
							<p>
								Conecte uma caixa no{" "}
								<a href="/" target="_blank" rel="noreferrer">
									painel
								</a>{" "}
								e atualize esta página.
							</p>
						)}
					</>
				) : (
					<>
						<h2>Autorizar agente</h2>
						<label>
							Nome do agente
							<input required maxLength={80} {...agent.register("nome")} />
						</label>
					</>
				)}
				<b>Caixas permitidas</b>
				<small>Inclui consulta de totais, assuntos e remetentes.</small>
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
				<b>Permissões adicionais</b>
				{(["ler", "anexos", "enviar"] as const).map((field, i) => (
					<label key={field} className="check">
						<input type="checkbox" {...agent.register(field)} />
						{
							[
								"Ler corpo das mensagens",
								"Listar e baixar anexos",
								"Propor envios e respostas",
							][i]
						}
					</label>
				))}
				<Button disabled={busy || !contas.length}>
					<ShieldCheck />
					{ticket ? "Autorizar " + appName : "Gerar token MCP"}
				</Button>
				{ticket && (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={() => run("oauth/consent", { ticket, allow: false })}
					>
						Cancelar
					</Button>
				)}
			</form>
		</div>
	);
}

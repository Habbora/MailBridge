import { Button } from "./components/ui/button";
import type { DashboardState } from "../../packages/core/models";
import type { Controls } from "./useDashboard";
import { ShieldCheck } from "lucide-react";
export function Agents({
	data,
	controls,
}: {
	data: DashboardState;
	controls: Controls;
}) {
	const { contas, agentes } = data;
	const { busy, run, agent, remove, notify } = controls;
	const email = (id: string) => contas.find((c) => c.id === id)?.email;
	return (
		<div className="grid xl:grid-cols-[1fr_360px] gap-5 items-start">
			<section className="card">
				<h2>Agentes MCP</h2>
				<p className="mb-5 text-slate-500">{location.origin}/mcp</p>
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
			<form
				className="card"
				onSubmit={agent.handleSubmit((v) => {
					if (!v.contas.length) return notify("Selecione uma conta.");
					run("agente", v);
				})}
			>
				<h2>Autorizar agente</h2>
				<label>
					Nome do agente
					<input required maxLength={80} {...agent.register("nome")} />
				</label>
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
					Gerar token MCP
				</Button>
			</form>
		</div>
	);
}

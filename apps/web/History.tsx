import type { DashboardState } from "../../packages/core/models";
import { date } from "./lib/api";
export function History({ historico }: Pick<DashboardState, "historico">) {
	return (
		<section className="card">
			<h2>Últimas operações</h2>
			{!historico.length && <p className="mt-4">Sem operações registradas.</p>}
			{historico.map((h, i) => (
				<div key={i} className="row">
					<small>{date(h.quando)}</small>
					<b>{h.agente}</b>
					<span>{h.acao}</span>
					{h.conta}
					<span className="ml-auto">{h.ok ? "OK" : "Falha"}</span>
				</div>
			))}
		</section>
	);
}

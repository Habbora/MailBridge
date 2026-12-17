import type { DashboardState } from "../../packages/core/models";

export function Usage({ uso }: Pick<DashboardState, "uso">) {
	return (
		<section className="card">
			<h2>Consumo do espaço</h2>
			<p className="my-4">
				Por minuto · {uso.limites.agente} chamadas e {uso.limites.proposta}{" "}
				propostas por agente · {uso.limites.conta} consultas por caixa
			</p>
			<p>
				{uso.ativas}/{uso.limites.simultaneas} conexões · {uso.entradas} itens
				em cache por até {uso.limites.ttl} s
			</p>
			{[
				"Consultas IMAP",
				"Acertos de cache",
				"Consultas agrupadas",
				"Bloqueios",
			].map((x, i) => (
				<div className="row justify-between" key={x}>
					{x}
					<b>{[uso.consultas, uso.acertos, uso.agrupadas, uso.bloqueios][i]}</b>
				</div>
			))}
		</section>
	);
}

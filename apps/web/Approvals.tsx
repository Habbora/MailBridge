import { Button } from "./components/ui/button";
import type { DashboardState } from "../../packages/core/models";
import type { Controls } from "./useDashboard";

export function Approvals({
	data,
	controls,
}: {
	data: DashboardState;
	controls: Controls;
}) {
	const { contas, agentes, fila } = data;
	const { busy, run } = controls;
	const email = (id: string) => contas.find((c) => c.id === id)?.email;
	return (
		<section className="card">
			<h2>Envios para aprovação</h2>
			{!fila.length && <p className="mt-4">Nenhum envio pendente.</p>}
			{fila.map((draft) => (
				<article
					className="border-t border-slate-200 mt-4 pt-4 space-y-3 wrap-anywhere"
					key={draft.id}
				>
					<small>
						{agentes.find((a) => a.id === draft.agente)?.nome} ·{" "}
						{email(draft.conta)} via{" "}
						{contas.find((c) => c.id === draft.conta)?.smtp}
					</small>
					<h2>Para {draft.para}</h2>
					<b>{draft.assunto}</b>
					<p className="whitespace-pre-wrap py-3">{draft.texto}</p>
					<Button
						disabled={busy}
						onClick={() =>
							confirm("Enviar agora para " + draft.para + "?") &&
							run("decidir", { id: draft.id, aprovar: true })
						}
					>
						Aprovar e enviar
					</Button>
					<Button
						variant="destructive"
						disabled={busy}
						onClick={() => run("decidir", { id: draft.id, aprovar: false })}
					>
						Descartar
					</Button>
				</article>
			))}
		</section>
	);
}

import { t, locale } from "./i18n";
import type { DashboardState } from "../../packages/core/models";

export function Usage({ uso }: Pick<DashboardState, "uso">) {
	if (!uso) return null;
	return (
		<section className="card">
			<h2>{t("Seu consumo")}</h2>
			<p className="my-4">
				{t(
					"Por minuto · {calls} chamadas e {proposals} propostas por agente · {queries} consultas por caixa",
					{
						calls: uso.limites.agente.toLocaleString(locale),
						proposals: uso.limites.proposta.toLocaleString(locale),
						queries: uso.limites.conta.toLocaleString(locale),
					},
				)}
			</p>
			<p>
				{t(
					"{active}/{capacity} conexões · {items} itens em cache por até {seconds} s",
					{
						active: uso.ativas.toLocaleString(locale),
						capacity: uso.limites.simultaneas.toLocaleString(locale),
						items: uso.entradas.toLocaleString(locale),
						seconds: uso.limites.ttl.toLocaleString(locale),
					},
				)}
			</p>
			{[
				t("Consultas IMAP"),
				t("Acertos de cache"),
				t("Consultas agrupadas"),
				t("Bloqueios"),
			].map((x, i) => (
				<div className="row justify-between" key={x}>
					{x}
					<b>
						{[uso.consultas, uso.acertos, uso.agrupadas, uso.bloqueios][
							i
						].toLocaleString(locale)}
					</b>
				</div>
			))}
		</section>
	);
}

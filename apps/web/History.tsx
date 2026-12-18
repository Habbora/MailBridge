import { t } from "./i18n";
import type { DashboardState } from "../../packages/core/models";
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
export function History({ historico }: Pick<DashboardState, "historico">) {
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

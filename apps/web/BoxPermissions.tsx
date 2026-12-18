import { t } from "./i18n";
import type { BoxPermissions } from "../../packages/core/models";
export const readOnly: BoxPermissions = {
	ler: true,
	anexos: false,
	organizar: false,
	autoMover: false,
	apagar: false,
	autoApagar: false,
	restaurar: false,
	lixeiraVirtual: true,
	rascunhos: false,
	enviar: false,
	autoEnviar: false,
};
export const envelopes = { ...readOnly, ler: false };
export function BoxEditor({
	value: p,
	onChange,
	smtp,
}: {
	value: BoxPermissions;
	onChange: (v: BoxPermissions) => void;
	smtp: boolean;
}) {
	const full = {
		ler: true,
		anexos: true,
		organizar: true,
		apagar: true,
		restaurar: true,
		lixeiraVirtual: p.lixeiraVirtual,
		rascunhos: true,
		enviar: smtp,
		autoEnviar: smtp,
	};
	const all = Object.entries(full).every(
		([k, v]) => p[k as keyof BoxPermissions] === v,
	);
	const field = (
		key: keyof BoxPermissions,
		label: string,
		disabled = false,
	) => (
		<label className="check">
			<input
				type="checkbox"
				disabled={disabled}
				checked={!!p[key]}
				onChange={(e) =>
					onChange({
						...p,
						[key]: e.target.checked,
						...(key === "organizar" &&
							!e.target.checked && { autoMover: false }),
						...(key === "apagar" && !e.target.checked && { autoApagar: false }),
						...(key === "enviar" && !e.target.checked && { autoEnviar: false }),
						...((key === "apagar" || key === "restaurar") &&
							!e.target.checked &&
							!p[key === "apagar" ? "restaurar" : "apagar"] && {
								lixeiraVirtual: true,
							}),
					})
				}
			/>
			{label}
		</label>
	);
	return (
		<div className="grid gap-2">
			<label className="check rounded-lg bg-teal-50 p-2">
				<input
					type="checkbox"
					checked={all}
					onChange={(e) =>
						onChange(e.target.checked ? { ...p, ...full } : envelopes)
					}
				/>
				<strong>{t("Controle total")}</strong>
			</label>
			{field("ler", t("Ler corpo das mensagens"))}
			{field("anexos", t("Listar e baixar anexos"))}
			{field("organizar", t("Criar pastas e mover mensagens"))}
			{p.organizar && (
				<div className="ml-2 border-l-2 border-teal-500 pl-3">
					{field("autoMover", t("Mover entre pastas sem aprovação"))}
				</div>
			)}
			{field("rascunhos", t("Salvar rascunhos sem enviar"))}
			{(p.organizar || p.rascunhos) && (
				<small>
					{t(
						"Selecione também as pastas de origem e destino, incluindo Rascunhos se necessário. Por padrão, só a INBOX é autorizada.",
					)}
				</small>
			)}
			{field("apagar", t("Apagar (mover para a lixeira)"))}
			{p.apagar && (
				<div className="ml-2 border-l-2 border-teal-500 pl-3">
					{field("autoApagar", t("Mover para a lixeira sem aprovação"))}
				</div>
			)}
			{field("restaurar", t("Restaurar mensagens"))}
			{(p.apagar || p.restaurar) && (
				<div className="ml-2 border-l-2 border-teal-500 pl-3 space-y-1">
					{field("lixeiraVirtual", t("Usar lixeira virtual"))}
					<small>
						{p.lixeiraVirtual
							? t(
									"Uma pasta por autorização ficará visível no webmail. Você poderá recuperar as mensagens mesmo após revogar o acesso.",
								)
							: t(
									"Autorize a lixeira real nas pastas. As regras de limpeza do provedor serão aplicadas.",
								)}
					</small>
				</div>
			)}
			{(p.autoMover || p.autoApagar) && (
				<p
					role="alert"
					className="text-amber-950 bg-amber-50 p-2 rounded-md text-xs"
				>
					{t(
						"As ações sem aprovação são imediatas e podem afetar várias mensagens de uma vez. Restaurar mensagens exige aprovação.",
					)}
				</p>
			)}
			{field("enviar", t("Propor envios e respostas"), !smtp)}
			{!smtp && <small>{t("Configure o SMTP para habilitar envios.")}</small>}
			{smtp && p.enviar && (
				<div className="ml-2 border-l-2 pl-3 border-teal-500">
					{field("autoEnviar", t("Permitir envio automático"))}
					{p.autoEnviar && (
						<p
							role="alert"
							className="text-amber-950 bg-amber-50 p-2 rounded-md text-xs"
						>
							{t(
								"O agente poderá enviar e responder e-mails imediatamente, sem sua aprovação no painel. As propostas continuam pendentes.",
							)}
						</p>
					)}
				</div>
			)}
		</div>
	);
}

import { t } from "./i18n";
import { useState } from "react";
import { ServerFields } from "./AccountForm";
import { Button } from "./components/ui/button";
import type { Controls } from "./useDashboard";
import type { ProviderTemplate } from "../../packages/core/models";
export function Templates({ controls }: { controls: Controls }) {
	const [editing, set] = useState<ProviderTemplate>();
	const { busy, run } = controls;
	return (
		<div className="space-y-4">
			<p>
				{controls.d?.modelos.length
					? t("Editar ou excluir um modelo não altera as contas já conectadas.")
					: t(
							"Nenhum provedor cadastrado. Crie um modelo para reutilizar os servidores em outras contas.",
						)}
			</p>
			{controls.d?.modelos.map((m) => (
				<div key={m.id} className="row">
					<div className="mr-auto">
						<b>{m.nome}</b>
						<p>
							{m.host} {m.smtp && " · " + m.smtp + ":" + m.porta}
						</p>
					</div>
					<Button variant="outline" disabled={busy} onClick={() => set(m)}>
						{t("Editar")}
					</Button>
					<Button
						variant="destructive"
						disabled={busy}
						onClick={() => {
							if (confirm(t("Remover o modelo {name}?", { name: m.nome })))
								run("modelo/remover", { id: m.id }, () => set(undefined));
						}}
					>
						{t("Excluir")}
					</Button>
				</div>
			))}
			<form
				key={editing?.id ?? "new"}
				onSubmit={(e) => {
					e.preventDefault();
					const form = e.currentTarget;
					run(
						"modelo",
						{ ...Object.fromEntries(new FormData(form)), id: editing?.id },
						() => {
							form.reset();
							set(undefined);
						},
					);
				}}
			>
				<h2>{editing ? t("Editar provedor") : t("Novo provedor")}</h2>
				<label>
					{t("Nome do provedor")}
					<input
						required
						name="nome"
						maxLength={80}
						defaultValue={editing?.nome}
					/>
				</label>
				<ServerFields settings={editing} />
				<div className="flex gap-2">
					<Button disabled={busy}>
						{editing ? t("Salvar modelo") : t("Adicionar provedor")}
					</Button>
					{editing && (
						<Button
							type="button"
							variant="outline"
							onClick={() => set(undefined)}
						>
							{t("Cancelar")}
						</Button>
					)}
				</div>
			</form>
		</div>
	);
}

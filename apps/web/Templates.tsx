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
				Os modelos preenchem os servidores ao conectar uma conta. Alterações não
				afetam contas já salvas.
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
						Editar
					</Button>
					<Button
						variant="destructive"
						disabled={busy}
						onClick={() => {
							if (confirm("Remover o modelo " + m.nome + "?"))
								run("modelo/remover", { id: m.id }, () => set(undefined));
						}}
					>
						Excluir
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
				<h2>{editing ? "Editar provedor" : "Novo provedor"}</h2>
				<label>
					Nome do provedor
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
						{editing ? "Salvar modelo" : "Adicionar provedor"}
					</Button>
					{editing && (
						<Button
							type="button"
							variant="outline"
							onClick={() => set(undefined)}
						>
							Cancelar
						</Button>
					)}
				</div>
			</form>
		</div>
	);
}

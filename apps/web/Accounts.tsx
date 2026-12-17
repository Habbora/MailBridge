import { Button } from "./components/ui/button";
import type { DashboardState } from "../../packages/core/models";
import type { Controls } from "./useDashboard";
import { Search, Inbox } from "lucide-react";
import { date } from "./lib/api";
import { useState } from "react";
import { AccountForm, Dialog } from "./AccountForm";
import { Templates } from "./Templates";
import { Connect } from "./Connect";
export function Accounts({
	data,
	controls,
	search,
	setSearch,
}: {
	data: DashboardState;
	controls: Controls;
	search: string;
	setSearch: (value: string) => void;
}) {
	const { busy, run, remove } = controls;
	const { contas } = data;
	const [editing, edit] = useState<DashboardState["contas"][number]>();
	const [templates, show] = useState(false);
	const close = () => {
		edit(undefined);
		show(false);
		controls.notify("");
	};
	const filtered = contas.filter((c) =>
		(c.email + " " + c.host).toLowerCase().includes(search.toLowerCase()),
	);
	return (
		<div className="grid xl:grid-cols-[1fr_340px] gap-5 items-start">
			<section className="card">
				<div className="flex justify-between flex-wrap gap-2 mb-4">
					<h2>Caixas de entrada</h2>
					<Button
						variant="outline"
						onClick={() => {
							controls.notify("");
							show(true);
						}}
					>
						Provedores
					</Button>
				</div>
				<small>Monitoramento a cada 5 min</small>
				<div className="mb-3">
					{templates && (
						<Dialog
							title="Modelos de provedor"
							close={close}
							controls={controls}
						>
							<Templates controls={controls} />
						</Dialog>
					)}
					{editing && (
						<Dialog title="Editar conta" close={close} controls={controls}>
							<AccountForm
								account={editing}
								controls={controls}
								done={() => edit(undefined)}
							/>
						</Dialog>
					)}
				</div>
				<label className="relative mb-4">
					<Search size={16} className="absolute left-3 top-3 text-slate-400" />
					<input
						aria-label="Buscar contas"
						placeholder="Buscar e-mail ou servidor"
						className="pl-9!"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				{!filtered.length && (
					<div className="text-center py-16 text-slate-500">
						<Inbox className="mx-auto mb-3 text-teal-700" size={32} />
						{search
							? "Nenhuma conta encontrada."
							: "Conecte a primeira caixa de e-mail."}
					</div>
				)}
				{filtered.map((c) => (
					<article key={c.id} className="row">
						<div className="flex-1 min-w-44">
							<b>{c.email}</b>
							<p className="text-slate-500 my-1">
								{c.host} · {c.provider || "Senha"} ·{" "}
								{c.smtp
									? "SMTP " + c.smtp + ":" + (c.porta ?? 587)
									: "Sem SMTP"}
							</p>
							<small>
								{c.monitor ? date(c.monitor.quando) : "Aguardando monitor"}
							</small>
						</div>
						<span
							className={c.monitor?.ok ? "text-teal-700" : "text-amber-700"}
						>
							{c.monitor?.ok
								? c.monitor.total +
									" mensagens" +
									(c.monitor.novos ? " • Novos IDs" : "")
								: "Verificar"}
						</span>
						<div>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => {
									controls.notify("");
									edit(c);
								}}
							>
								{c.provider ? "Reautorizar" : "Editar"}
							</Button>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => run("teste", { id: c.id })}
							>
								Testar
							</Button>
							<Button
								variant="destructive"
								disabled={busy}
								onClick={() => remove(c)}
							>
								Desconectar
							</Button>
						</div>
					</article>
				))}
			</section>
			<Connect controls={controls} providers={data.oauth} />
		</div>
	);
}

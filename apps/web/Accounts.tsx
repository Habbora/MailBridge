import { t, locale } from "./i18n";
import { api } from "./lib/api";
import { useQuery } from "@tanstack/react-query";
import { Button } from "./components/ui/button";
import type { DashboardState } from "../../packages/core/models";
import type { Controls } from "./useDashboard";
import { Search, Inbox } from "lucide-react";
import { date } from "./lib/api";
import { useState } from "react";
import { AccountForm, Dialog } from "./AccountForm";
import { Templates } from "./Templates";
import { Connect } from "./Connect";
import { ConnectionHistory } from "./ConnectionHistory";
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
		<div className="grid xl:grid-cols-[minmax(0,1fr)_340px] xl:grid-rows-[auto_1fr] gap-5 items-start">
			<section className="card">
				<div className="flex justify-between flex-wrap gap-2 mb-4">
					<h2>{t("Caixas de entrada")}</h2>
					<div className="flex gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
						<Button
							variant="outline"
							onClick={() => {
								controls.notify("");
								show(true);
							}}
						>
							{t("Provedores")}
						</Button>
						<Button asChild className="xl:hidden">
							<a href="#conectar-conta">{t("Nova caixa")}</a>
						</Button>
					</div>
				</div>
				<div className="flex items-center justify-between gap-2 flex-wrap">
					<small>{t("Monitoramento a cada 5 min")}</small>
					<a
						href="#historico-conexoes"
						className="text-teal-800 hover:underline font-medium text-sm max-md:py-3"
					>
						{t("Ver histórico de conexões")}
					</a>
				</div>
				<div className="mb-3">
					{templates && (
						<Dialog
							title={t("Modelos de provedor")}
							close={close}
							controls={controls}
						>
							<Templates controls={controls} />
						</Dialog>
					)}
					{editing && (
						<Dialog title={t("Editar conta")} close={close} controls={controls}>
							<AccountForm
								account={editing}
								controls={controls}
								done={() => edit(undefined)}
							/>
						</Dialog>
					)}
				</div>
				<label className="relative mb-4">
					<Search
						size={16}
						className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
					/>
					<input
						aria-label={t("Buscar contas")}
						type="search"
						autoCapitalize="none"
						autoCorrect="off"
						placeholder={t("Buscar e-mail ou servidor")}
						className="pl-9!"
						value={search}
						onChange={(e) => setSearch(e.target.value)}
					/>
				</label>
				{!filtered.length && (
					<div className="text-center py-6 sm:py-16 text-slate-500">
						<Inbox className="mx-auto mb-3 text-teal-700" size={32} />
						{search
							? t("Nenhuma conta encontrada.")
							: t("Conecte a primeira caixa de e-mail.")}
					</div>
				)}
				{filtered.map((c) => (
					<article key={c.id} className="row max-sm:gap-2">
						<div className="max-sm:w-full sm:flex-1 sm:min-w-44">
							<b>{c.email}</b>
							<p className="text-slate-500 my-1">
								{c.host} · {c.provider || t("Senha")} ·{" "}
								{c.smtp
									? "SMTP " + c.smtp + ":" + (c.porta ?? 587)
									: t("Sem SMTP")}
							</p>
							<small>
								{c.monitor ? date(c.monitor.quando) : t("Aguardando monitor")}
							</small>
							{c.monitor?.deliveryOk === false && (
								<p className="text-xs text-amber-800">
									{t(
										"A consulta de entregas ficou incompleta. O monitor tentará novamente.",
									)}
								</p>
							)}
						</div>
						<span
							className={c.monitor?.ok ? "text-teal-700" : "text-amber-700"}
						>
							{c.monitor?.ok
								? (c.monitor.total === 1
										? t("1 mensagem")
										: t("{count} mensagens", {
												count: c.monitor.total.toLocaleString(locale),
											})) + (c.monitor.novos ? " • " + t("Novos IDs") : "")
								: t("Verificar")}
						</span>
						<div className="max-sm:grid max-sm:w-full max-sm:grid-cols-2 max-sm:gap-2">
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => {
									controls.notify("");
									edit(c);
								}}
							>
								{c.provider ? t("Reautorizar") : t("Editar")}
							</Button>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => run("teste", { id: c.id })}
							>
								{t("Testar")}
							</Button>
							<Button
								variant="destructive"
								className="max-sm:col-span-2"
								disabled={busy}
								onClick={() =>
									remove(
										c.id,
										t(
											"Desconectar a conta e remover seus avisos, filtros e autorizações?",
										),
									)
								}
							>
								{t("Desconectar")}
							</Button>
						</div>
						{(c.smtp || c.trackOpens) && (
							<div className="w-full rounded-lg bg-slate-50 px-3 py-2">
								<label className="check">
									<input
										type="checkbox"
										checked={!!c.trackOpens}
										disabled={busy || controls.isFetching}
										aria-label={t("Acompanhar aberturas em {email}", {
											email: c.email,
										})}
										aria-describedby={"aberturas-" + c.id}
										onChange={(event) =>
											run("rastreamento", {
												conta: c.id,
												ativo: event.target.checked,
											})
										}
									/>
									{t("Acompanhar aberturas")}
								</label>
								<div
									id={"aberturas-" + c.id}
									className="mt-1 space-y-1 text-xs leading-relaxed text-slate-600"
								>
									<p>
										{data.trackingPixel
											? t(
													"Ao ativar, os próximos e-mails pedirão confirmação de leitura e incluirão uma imagem de rastreamento.",
												)
											: t(
													"Ao ativar, os próximos e-mails só pedirão confirmação de leitura. A imagem de rastreamento exige uma URL pública HTTPS.",
												)}
									</p>
									{data.trackingPixel && (
										<p>
											{t(
												"Imagens podem ser bloqueadas ou carregadas automaticamente, inclusive na cópia em Enviados. Esse sinal não comprova leitura.",
											)}
										</p>
									)}
									<p>
										{t(
											"Ao desativar, o MailBridge deixa de registrar novas aberturas, inclusive de mensagens anteriores.",
										)}
									</p>
								</div>
							</div>
						)}
						<Recovery conta={c.id} />
					</article>
				))}
			</section>
			<div className="min-w-0 xl:row-span-2">
				<Connect controls={controls} providers={data.oauth} />
			</div>
			<ConnectionHistory attempts={data.conexoes} />
		</div>
	);
}
function Recovery({ conta }: { conta: string }) {
	const [open, setOpen] = useState(false);
	const folders = useQuery<{ pastas: { pasta: string }[] }>({
		queryKey: ["recuperacao", conta],
		queryFn: () => api("pastas", { conta }),
		enabled: open,
		retry: false,
	});
	const paths =
		folders.data?.pastas.filter((f) => /MBVault-/i.test(f.pasta)) ?? [];
	return (
		<details className="w-full" onToggle={(e) => setOpen(e.currentTarget.open)}>
			<summary className="text-teal-800 cursor-pointer text-xs">
				{t("Recuperar mensagens da lixeira virtual")}
			</summary>
			<div className="pt-3 space-y-2 text-xs">
				{folders.isLoading ? (
					t("Consultando pastas…")
				) : folders.isError ? (
					t("Não foi possível consultar as pastas.")
				) : paths.length ? (
					<>
						<p>
							{t(
								"No webmail, abra a pasta abaixo e mova as mensagens de volta para a caixa de entrada. As pastas são preservadas após a revogação.",
							)}
						</p>
						{paths.map((f) => (
							<code key={f.pasta} className="block break-all">
								{f.pasta}
							</code>
						))}
					</>
				) : (
					t("Nenhuma lixeira virtual encontrada.")
				)}
			</div>
		</details>
	);
}

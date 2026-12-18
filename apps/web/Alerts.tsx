import { t } from "./i18n";
import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import type { DashboardState, MailAlert } from "../../packages/core/models";
import { Button } from "./components/ui/button";
import { api, date } from "./lib/api";
import type { Controls } from "./useDashboard";
type Props = { data: DashboardState; controls: Controls };
type Page = { items: (MailAlert & { seq: number })[]; more: boolean };
const terms = (value: FormDataEntryValue | null) =>
	String(value ?? "")
		.split(/[,;\n]/)
		.map((s) => s.trim())
		.filter(Boolean);
export function Alerts({ data, controls }: Props) {
	const [selected, set] = useState("");
	const box = data.contas.find((c) => c.id === selected) ?? data.contas[0];
	if (!box)
		return (
			<p className="card">
				{t("Conecte uma caixa em Contas para configurar seus avisos.")}
			</p>
		);
	return (
		<div className="space-y-5">
			<label className="max-w-md">
				{t("Caixa monitorada")}
				<select
					value={box.id}
					onChange={(e) => {
						set(e.target.value);
						controls.notify("");
					}}
				>
					{data.contas.map((c) => (
						<option value={c.id} key={c.id}>
							{c.email}
						</option>
					))}
				</select>
			</label>
			<InboxAlerts
				key={box.id + box.email + box.host}
				box={box}
				controls={controls}
			/>
		</div>
	);
}
function InboxAlerts({
	box,
	controls,
}: {
	box: DashboardState["contas"][number];
	controls: Controls;
}) {
	const settings = box.avisos;
	const [enabled, set] = useState(!!settings);
	const history = useInfiniteQuery({
		queryKey: ["avisos", box.id, box.email, box.host],
		initialPageParam: undefined as number | undefined,
		queryFn: ({ pageParam }): Promise<Page> =>
			api("avisos", { conta: box.id, before: pageParam }),
		getNextPageParam: (last) =>
			last.more ? last.items.at(-1)?.seq : undefined,
		refetchInterval: 60000,
	});
	const items = history.data?.pages.flatMap((p) => p.items) ?? [];
	return (
		<div className="grid xl:grid-cols-[minmax(0,1fr)_360px] gap-5 items-start">
			<form
				className="card xl:col-start-2 xl:row-start-1"
				onSubmit={(e) => {
					e.preventDefault();
					const fields = new FormData(e.currentTarget);
					controls.run("avisos/configurar", {
						conta: box.id,
						ativo: enabled,
						assuntos: terms(fields.get("assuntos")),
						remetentes: terms(fields.get("remetentes")),
						desde: fields.get("desde") || undefined,
					});
				}}
			>
				<h2>{t("Filtros de aviso")}</h2>
				<label className="check">
					<input
						type="checkbox"
						checked={enabled}
						onChange={(e) => set(e.target.checked)}
					/>
					<span className="min-w-0">
						{t("Ativar avisos desta caixa")}
						<span className="block font-medium text-teal-800 sm:hidden">
							{box.email}
						</span>
					</span>
				</label>
				<label>
					{t("Palavras no assunto")}
					<input
						name="assuntos"
						defaultValue={settings?.assuntos.join(", ")}
						placeholder={t("cobrança, vencimento")}
					/>
				</label>
				<label>
					{t("Remetentes exatos")}
					<input
						name="remetentes"
						defaultValue={settings?.remetentes.join(", ")}
						placeholder={t("financeiro@example.com")}
					/>
				</label>
				<label>
					{t("Recebido desde (UTC)")}
					<input type="date" name="desde" defaultValue={settings?.desde} />
				</label>
				<p>
					{t(
						"Separe opções por vírgula. Basta uma opção de cada campo preenchido. Informe ao menos um assunto ou remetente.",
					)}
				</p>
				<small>
					{t(
						"Ao ativar, a primeira verificação registra a posição da caixa. Somente mensagens posteriores podem gerar avisos. A verificação ocorre a cada cinco minutos.",
					)}
				</small>
				<Button disabled={controls.busy}>{t("Salvar filtros")}</Button>
			</form>
			<section className="card">
				<div className="flex flex-wrap gap-3 justify-between items-center">
					<h2>{t("Avisos da INBOX")}</h2>
					<Button
						variant="outline"
						disabled={history.isFetching}
						onClick={() => void history.refetch()}
					>
						{t("Atualizar avisos")}
					</Button>
				</div>
				<p className="my-3 text-teal-800">
					{!settings
						? t("Avisos desativados")
						: !settings.cursor
							? t("Aguardando a primeira verificação")
							: box.monitor?.ok
								? t("Monitor ativo")
								: t("Falha na última verificação")}
				</p>
				{history.error ? (
					<p role="alert">{history.error.message}</p>
				) : history.isPending ? (
					<p>{t("Carregando…")}</p>
				) : !items.length ? (
					<div className="text-center py-12 text-slate-500">
						<Bell className="mx-auto mb-3" />
						{t("Nenhum aviso registrado.")}
					</div>
				) : (
					items.map((m) => (
						<article
							className="py-4 border-t border-slate-100 wrap-anywhere"
							key={m.seq}
						>
							<small>{date(m.recebido)}</small>
							<h3 className="font-semibold">{m.assunto || t("Sem assunto")}</h3>
							<p>{m.de.join(", ") || t("Remetente indisponível")}</p>
						</article>
					))
				)}
				{history.hasNextPage && (
					<Button
						variant="outline"
						disabled={history.isFetching}
						onClick={() => void history.fetchNextPage()}
					>
						{t("Ver anteriores")}
					</Button>
				)}
				<p className="text-slate-500 mt-4">
					{t(
						"Visível neste espaço do painel. Sem corpo, anexos ou envio externo.",
					)}
				</p>
			</section>
		</div>
	);
}

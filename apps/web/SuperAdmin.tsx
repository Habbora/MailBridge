import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { t } from "./i18n";
import { api } from "./lib/api";
import { Button } from "./components/ui/button";
import {
	categories,
	categoryLabels,
	freePlan,
	type PlatformAdmin,
	type Plan,
	type PlatformUser,
	type Footers,
} from "../../packages/db/platform-types";
import { displayPlan, numeric, price } from "./plan-format";
import { Result, useSave } from "./PlatformSave";

function PlanForm({ plan }: { plan?: Plan }) {
	const save = useSave();
	return (
		<form
			className="pt-4"
			onSubmit={(e) => {
				e.preventDefault();
				const fd = new FormData(e.currentTarget);
				save.mutate({
					path: "plan",
					data: {
						id: plan?.id,
						name: fd.get("name"),
						priceCents: Math.round(Number(fd.get("price")) * 100),
						...Object.fromEntries(
							categories.map((c) => [c, Number(fd.get(c))]),
						),
					},
				});
			}}
		>
			<div className="grid sm:grid-cols-2 gap-3">
				<label>
					{t("Nome do plano")}
					<input
						name="name"
						maxLength={48}
						required
						defaultValue={plan?.name}
					/>
				</label>
				<label>
					{t("Valor mensal em reais")}
					<input
						type="number"
						min="0"
						step="0.01"
						max="1000000"
						name="price"
						defaultValue={(plan?.priceCents ?? 0) / 100}
						readOnly={plan?.id === freePlan}
						required
					/>
				</label>
			</div>
			<div className="grid sm:grid-cols-3 gap-3">
				{categories.map((c) => (
					<label key={c}>
						{t(categoryLabels[c])}
						<input
							type="number"
							min="0"
							max="100000000"
							name={c}
							defaultValue={plan?.[c]}
							required
						/>
					</label>
				))}
			</div>
			<Button className="self-start" disabled={save.isPending}>
				{plan ? t("Salvar alterações") : t("Criar plano")}
			</Button>
			<Result save={save} />
		</form>
	);
}
function Subscribers({ plans }: { plans: Plan[] }) {
	const [search, setSearch] = useState("");
	const [page, setPage] = useState(0);
	const q = useQuery<PlatformUser[]>({
		queryKey: ["platform", "users", search, page],
		gcTime: 0,
		queryFn: () => api("platform/users", { search, page }),
	});
	const save = useSave();
	return (
		<div className="space-y-3">
			<label>
				{t("Procurar usuário")}
				<input
					type="search"
					placeholder={t("Buscar por e-mail")}
					maxLength={254}
					value={search}
					onChange={(e) => {
						setPage(0);
						setSearch(e.target.value);
					}}
				/>
			</label>
			<Result save={save} />
			{q.isError && <p role="alert">{q.error.message}</p>}
			{q.data?.length === 0 && <p>{t("Nenhum usuário encontrado.")}</p>}
			{q.data?.map((u) => (
				<form
					key={u.id + u.plan}
					className="row flex-row!"
					onSubmit={(e) => {
						e.preventDefault();
						const plan = new FormData(e.currentTarget).get("plan");
						save.mutate({ path: "assign", data: { id: u.id, plan } });
					}}
				>
					<div className="grow basis-56">
						<p className="font-medium">{u.email}</p>
						<small>
							{categories
								.map(
									(c) =>
										numeric(u.used[c]) +
										" " +
										t(categoryLabels[c]).toLowerCase(),
								)
								.join(" · ")}
						</small>
					</div>
					<select
						className="max-w-52"
						aria-label={t("Plano de {email}", { email: u.email })}
						defaultValue={u.plan}
						name="plan"
					>
						{plans.map((p) => (
							<option key={p.id} value={p.id}>
								{displayPlan(p)}
							</option>
						))}
					</select>
					<Button disabled={save.isPending}>{t("Aplicar")}</Button>
					<Button
						type="button"
						variant="outline"
						disabled={save.isPending}
						onClick={() => {
							if (
								u.active &&
								!window.confirm(
									t("Desativar o acesso de {email}?", { email: u.email }),
								)
							)
								return;
							save.mutate({
								path: "active",
								data: { id: u.id, active: !u.active },
							});
						}}
					>
						{u.active ? t("Desativar") : t("Ativar")}
					</Button>
				</form>
			))}
			<div className="flex flex-wrap gap-2 items-center">
				<Button
					variant="outline"
					disabled={page === 0}
					onClick={() => setPage(page - 1)}
				>
					{t("Anterior")}
				</Button>
				<span>{t("Página {page}", { page: numeric(page + 1) })}</span>
				<Button
					variant="outline"
					disabled={q.data?.length !== 25}
					onClick={() => setPage(page + 1)}
				>
					{t("Próxima")}
				</Button>
			</div>
		</div>
	);
}
function FooterForm({ data }: { data: PlatformAdmin }) {
	const save = useSave();
	const [values, setValues] = useState<Footers>(data.footers);
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				save.mutate({ path: "footers", data: values });
			}}
		>
			{(["platform", "customer"] as const).map((k) => (
				<fieldset className="space-y-2 min-w-0" key={k}>
					<label className="check">
						<input
							type="checkbox"
							checked={values[k].enabled}
							onChange={(e) =>
								setValues({
									...values,
									[k]: { ...values[k], enabled: e.target.checked },
								})
							}
						/>
						{k === "platform"
							? t("Aplicar nos e-mails da plataforma")
							: t("Aplicar nos envios e respostas dos clientes")}
					</label>
					<label>
						{t("Texto do rodapé")}
						<input
							required
							maxLength={140}
							value={values[k].text}
							onChange={(e) =>
								setValues({
									...values,
									[k]: { ...values[k], text: e.target.value },
								})
							}
						/>
					</label>
					<div className="bg-slate-50 p-3 rounded-lg text-slate-600 wrap-anywhere">
						{values[k].enabled ? (
							<>
								{values[k].text} ·{" "}
								<a href={data.origin} className="text-teal-800 underline">
									{data.origin}/
								</a>
							</>
						) : (
							t("Sem rodapé")
						)}
					</div>
				</fieldset>
			))}
			<Button className="self-start" disabled={save.isPending}>
				{t("Salvar rodapés")}
			</Button>
			<Result save={save} />
		</form>
	);
}
function SMTPForm({ data }: { data: PlatformAdmin }) {
	const { smtp, queue } = data;
	const save = useSave();
	// Keep the write-only password out of the query and mutation caches.
	const [state, setState] = useState({
		pending: false,
		message: "",
		error: "",
	});
	const client = useQueryClient();
	return (
		<div className="space-y-4">
			<p>
				{smtp
					? t("Remetente ativo · {email} ({source})", {
							email: smtp.from,
							source: smtp.source === "panel" ? t("painel") : t("ambiente"),
						})
					: t("SMTP institucional pendente de configuração.")}
			</p>
			<p className="text-slate-600">
				{t(
					"Últimos 7 dias · {sent} enviados · {waiting} na fila · {sending} em andamento · {failed} falhas",
					{
						sent: numeric(queue.sent),
						waiting: numeric(queue.waiting),
						sending: numeric(queue.sending),
						failed: numeric(queue.failed),
					},
				)}
			</p>
			<form
				onSubmit={async (e) => {
					e.preventDefault();
					const form = e.currentTarget,
						fd = new FormData(form);
					setState({ pending: true, error: "", message: "" });
					(form.elements.namedItem("password") as HTMLInputElement).value = "";
					try {
						await api("platform/smtp", {
							...Object.fromEntries(fd),
							port: Number(fd.get("port")),
						});
						await client.invalidateQueries({ queryKey: ["platform"] });
						setState({
							pending: false,
							error: "",
							message: t("Conexão verificada e configurações salvas."),
						});
					} catch (error) {
						setState({
							pending: false,
							error: (error as Error).message,
							message: "",
						});
					}
				}}
			>
				<div className="grid sm:grid-cols-2 gap-3">
					<label>
						{t("Servidor SMTP")}
						<input
							name="host"
							required
							defaultValue={smtp?.host}
							placeholder={t("smtp.exemplo.com")}
						/>
					</label>
					<label>
						{t("Porta")}
						<select name="port" defaultValue={smtp?.port ?? 587}>
							<option value="587">587 · STARTTLS</option>
							<option value="465">465 · TLS</option>
						</select>
					</label>
					<label>
						{t("E-mail remetente")}
						<input
							type="email"
							name="from"
							required
							defaultValue={smtp?.from}
						/>
					</label>
					<label>
						{t("Usuário SMTP")}
						<input
							name="user"
							autoComplete="off"
							required
							defaultValue={smtp?.user}
						/>
					</label>
					<label>
						{t("Senha SMTP")}
						<input
							name="password"
							type="password"
							autoComplete="new-password"
							required
						/>
					</label>
				</div>
				<div className="flex flex-wrap gap-2">
					<Button disabled={state.pending || save.isPending}>
						{state.pending ? t("Verificando…") : t("Verificar e salvar")}
					</Button>
					{smtp?.source === "panel" && (
						<Button
							type="button"
							variant="outline"
							disabled={state.pending || save.isPending}
							onClick={() => {
								if (
									window.confirm(
										t(
											"Remover o SMTP do painel? Sem configuração no ambiente, os avisos e o cadastro ficarão indisponíveis.",
										),
									)
								)
									save.mutate({ path: "smtp/reset", data: {} });
							}}
						>
							{t("Restaurar configuração do ambiente")}
						</Button>
					)}
				</div>
				{state.message && <p role="status">{state.message}</p>}
				{state.error && (
					<p role="alert" className="text-rose-700">
						{state.error}
					</p>
				)}
				<Result save={save} />
			</form>
		</div>
	);
}
export default function SuperAdmin() {
	const { data, error } = useQuery<PlatformAdmin>({
		queryKey: ["platform", "admin"],
		gcTime: 0,
		queryFn: () => api("platform/admin"),
	});
	if (error) return <p role="alert">{error.message}</p>;
	if (!data) return <p>{t("Carregando configurações…")}</p>;
	return (
		<section className="card space-y-3">
			<h2 className="flex items-center gap-2">
				<SlidersHorizontal size={19} className="text-teal-700" />
				{t("Administração da plataforma")}
			</h2>
			{[
				[t("Usuários e assinaturas"), <Subscribers plans={data.plans} />],
				[
					t("Planos e franquias"),
					<div className="space-y-3">
						<p>
							{t(
								"As franquias são mensais. Alterações de plano preservam o consumo já realizado. Os preços são informativos durante o lançamento.",
							)}
						</p>
						{data.plans.map((p) => (
							<details
								className="border p-3 border-slate-200 rounded-xl"
								key={p.id}
							>
								<summary className="cursor-pointer wrap-anywhere">
									{displayPlan(p)} · {price(p)}
								</summary>
								<PlanForm plan={p} />
							</details>
						))}
						<details className="p-3 border border-teal-300 rounded-xl">
							<summary className="text-teal-800 cursor-pointer">
								{t("Novo plano")}
							</summary>
							<PlanForm />
						</details>
					</div>,
				],
				[
					t("Envio institucional e fila"),
					<SMTPForm key={data.smtp?.source} data={data} />,
				],
				[t("Rodapés de e-mail"), <FooterForm data={data} />],
				[
					t("Integrações"),
					<div className="space-y-2">
						<p>
							{t(
								"Pagamentos · desativados. As assinaturas são administradas manualmente.",
							)}
						</p>
						<p>
							{t(
								"WhatsApp · desativado. As notificações são enviadas por e-mail.",
							)}
						</p>
					</div>,
				],
			].map(([title, child]) => (
				<details
					className="group border-t border-slate-200 py-2"
					key={String(title)}
				>
					<summary className="flex py-2 items-center justify-between cursor-pointer font-medium">
						{title}
						<ChevronDown size={16} className="group-open:rotate-180" />
					</summary>
					<div className="pt-4">{child}</div>
				</details>
			))}
		</section>
	);
}

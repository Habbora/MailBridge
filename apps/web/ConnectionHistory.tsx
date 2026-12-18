import { CircleCheck, History, Search, TriangleAlert } from "lucide-react";
import { useState } from "react";
import type { ConnectionAttempt } from "../../packages/core/models";
import { Button } from "./components/ui/button";
import { connectionMessage } from "./connection-report";
import { locale, t } from "./i18n";
import { date } from "./lib/api";

const batchSize = 5;
const actions: Record<ConnectionAttempt["acao"], string> = {
	adicionar: t("Conexão de nova caixa"),
	editar: t("Edição da caixa"),
	testar: t("Teste manual"),
	monitor: t("Monitoramento automático"),
	oauth: t("Autorização OAuth"),
	cadastro: t("Cadastro por link"),
};

function Attempt({ attempt }: { attempt: ConnectionAttempt }) {
	const { ok, email, host, quando, total, duracaoMs, usuarioPersonalizado } =
		attempt;
	const Icon = ok ? CircleCheck : TriangleAlert;
	return (
		<li className="space-y-2 py-4 last:pb-0 wrap-anywhere">
			<div className="flex items-center flex-wrap gap-2">
				<span
					className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium ${ok ? "bg-teal-50 text-teal-800" : "bg-amber-50 text-amber-900"}`}
				>
					<Icon aria-hidden="true" size={14} />
					{ok ? t("Sucesso") : t("Falha")}
				</span>
				<bdi className="font-semibold">{email}</bdi>
				<time
					dateTime={quando}
					className="text-xs text-slate-500 tabular-nums sm:ml-auto"
				>
					{date(quando)}
				</time>
			</div>
			<div className="text-xs text-slate-600 leading-relaxed">
				<p>
					{actions[attempt.acao]} ·{" "}
					{usuarioPersonalizado
						? t("Usuário personalizado")
						: t("E-mail como usuário")}
				</p>
				<p>
					IMAP TLS · <bdi>{host}</bdi>:993 · {duracaoMs.toLocaleString(locale)}{" "}
					ms
					{ok && total !== undefined && (
						<>
							{" "}
							· INBOX ·{" "}
							{total === 1
								? t("1 mensagem")
								: t("{count} mensagens", {
										count: total.toLocaleString(locale),
									})}
						</>
					)}
				</p>
			</div>
			{!ok && (
				<p className="rounded-lg bg-amber-50 text-amber-950 p-3 leading-relaxed">
					{connectionMessage(attempt.motivo ?? "indisponivel")}
				</p>
			)}
		</li>
	);
}

export function ConnectionHistory({
	attempts = [],
}: {
	attempts?: ConnectionAttempt[];
}) {
	const [search, setSearch] = useState("");
	const [result, setResult] = useState("");
	const [limit, setLimit] = useState(batchSize);
	const term = search.trim().toLowerCase();
	const filtered = attempts.filter(
		(a) =>
			(!result || a.ok === (result === "sucesso")) &&
			`${a.email} ${a.host}`.toLowerCase().includes(term),
	);
	return (
		<section
			className="card scroll-mt-4"
			id="historico-conexoes"
			aria-labelledby="historico-titulo"
		>
			<h2 id="historico-titulo" className="flex items-center gap-2">
				<History
					size={20}
					aria-hidden="true"
					className="shrink-0 text-teal-700"
				/>
				{t("Histórico de conexões")}
			</h2>
			<p className="mt-1 text-sm text-slate-600">
				{t(
					"Até 50 tentativas de conexão IMAP em horário local, inclusive antes de salvar a caixa. O teste não verifica o envio por SMTP.",
				)}
			</p>
			{attempts.length > 0 && (
				<div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto]">
					<label className="relative">
						<Search
							size={16}
							aria-hidden="true"
							className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
						/>
						<input
							type="search"
							aria-label={t("Buscar no histórico")}
							placeholder={t("Buscar e-mail ou servidor")}
							autoCapitalize="none"
							autoCorrect="off"
							className="pl-9!"
							value={search}
							onChange={(e) => {
								setSearch(e.target.value);
								setLimit(batchSize);
							}}
						/>
					</label>
					<select
						aria-label={t("Filtrar por resultado")}
						value={result}
						onChange={(e) => {
							setResult(e.target.value);
							setLimit(batchSize);
						}}
					>
						<option value="">{t("Todos os resultados")}</option>
						<option value="falha">{t("Só falhas")}</option>
						<option value="sucesso">{t("Só sucessos")}</option>
					</select>
				</div>
			)}
			{!filtered.length ? (
				<p className="pt-5 text-slate-500">
					{attempts.length
						? t("Nenhuma tentativa corresponde aos filtros.")
						: t("Nenhuma tentativa registrada.")}
				</p>
			) : (
				<ol className="divide-y divide-slate-100">
					{filtered.slice(0, limit).map((a) => (
						<Attempt
							key={`${a.quando}-${a.email}-${a.host}-${a.acao}`}
							attempt={a}
						/>
					))}
				</ol>
			)}
			{filtered.length > limit && (
				<Button
					variant="outline"
					className="mt-4 w-full"
					onClick={() => setLimit(limit + batchSize)}
				>
					{t("Mostrar mais tentativas")}
				</Button>
			)}
		</section>
	);
}

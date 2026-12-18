import { t, locale } from "./i18n";
import { useQuery } from "@tanstack/react-query";
import {
	Activity,
	ArrowDownToLine,
	Send,
	FolderInput,
	Mail,
} from "lucide-react";
import { api } from "./lib/api";
import type { Identity } from "./Users";
import { Button } from "./components/ui/button";
import {
	categories,
	categoryLabels,
	type Subscription,
} from "../../packages/db/platform-types";
import { displayPlan, numeric } from "./plan-format";
import { Result, useSave } from "./PlatformSave";

const icons = {
	consultas: ArrowDownToLine,
	alteracoes: FolderInput,
	envios: Send,
};
type Status = Subscription & { pending: { id: string; email: string }[] };

function remaining(count: number, warning: boolean) {
	if (count === 1) {
		return warning ? t("Atenção · 1 restante") : t("1 restante");
	}
	return warning
		? t("Atenção · {count} restantes", { count: numeric(count) })
		: t("{count} restantes", { count: numeric(count) });
}

function Monthly({ status }: { status: Status }) {
	const save = useSave();
	return (
		<section className="card space-y-4">
			<div className="flex flex-wrap gap-3 justify-between items-start">
				<div>
					<h2 className="flex gap-2 items-center">
						<Activity size={19} className="text-teal-700" />
						{t("Assinatura individual")}
					</h2>
					<p className="mt-1 text-slate-600">
						{t("Renovação em {date} · sem cobrança", {
							date: new Date(status.renews).toLocaleDateString(locale, {
								timeZone: "America/Fortaleza",
							}),
						})}
					</p>
				</div>
				<span className="rounded-full bg-teal-50 font-medium text-teal-900 px-3 py-1.5 wrap-anywhere">
					{displayPlan(status.plan)}
				</span>
			</div>
			<div className="grid sm:grid-cols-3 gap-3">
				{categories.map((c) => {
					const limit = status.plan[c],
						used = status.used[c],
						pct = limit ? Math.min(100, (used / limit) * 100) : 100;
					const Icon = icons[c];
					return (
						<div
							key={c}
							className="space-y-2 border rounded-xl border-slate-200 p-3"
						>
							<p className="flex gap-2 items-center text-slate-600 font-medium">
								<Icon size={16} />
								{t(categoryLabels[c])}
							</p>
							<p className="text-lg font-semibold tabular-nums">
								{numeric(used)}{" "}
								<span className="text-sm font-normal text-slate-600">
									{t("de {limit}", { limit: numeric(limit) })}
								</span>
							</p>
							<progress
								aria-label={t(categoryLabels[c])}
								className={
									"h-2 w-full block " +
									(pct >= 100
										? "accent-rose-700"
										: pct >= 80
											? "accent-amber-600"
											: "accent-teal-700")
								}
								max="100"
								value={pct}
							/>
							<p
								className={
									"text-xs font-medium " +
									(pct >= 100
										? "text-rose-700"
										: pct >= 80
											? "text-amber-800"
											: "text-slate-600")
								}
							>
								{pct >= 100
									? limit === 0
										? t("Indisponível no plano")
										: t("Franquia esgotada")
									: remaining(limit - used, pct >= 80)}
							</p>
						</div>
					);
				})}
			</div>
			<p className="text-slate-600">
				{t(
					"Todas as suas caixas compartilham estas franquias. Um lote concluído conta como uma operação. Propostas e falhas não consomem saldo.",
				)}
			</p>
			{status.pending.length > 0 && (
				<div>
					<h3 className="font-semibold mb-2">
						{t("Confirme o endereço para receber os avisos semanais")}
					</h3>
					{status.pending.map((c) => (
						<div key={c.id} className="row justify-between">
							{c.email}
							<Button
								variant="outline"
								disabled={save.isPending}
								onClick={() =>
									save.mutate({ path: "verify", data: { id: c.id } })
								}
							>
								<Mail />
								{t("Enviar confirmação")}
							</Button>
						</div>
					))}
					<Result
						save={save}
						text={t("Envio solicitado. Confira sua caixa de entrada.")}
					/>
				</div>
			)}
		</section>
	);
}
export function Platform({ identity }: { identity: Identity }) {
	const status = useQuery<Status>({
		queryKey: ["platform", "status", identity.id],
		queryFn: () => api("platform/status"),
		refetchInterval: 60000,
	});
	return (
		<>
			{status.error && <p role="alert">{status.error.message}</p>}
			{status.data && <Monthly status={status.data} />}
		</>
	);
}

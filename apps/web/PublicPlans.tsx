import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import { t } from "./i18n";
import {
	categories,
	categoryLabels,
	freePlan,
	type Plan,
} from "../../packages/db/platform-types";
import { displayPlan, numeric, price } from "./plan-format";

export function PublicPlans() {
	const plans = useQuery<Plan[]>({
		queryKey: ["public-plans"],
		queryFn: async () => {
			const res = await fetch("/api/platform/plans");
			if (!res.ok) throw Error();
			return (await res.json()).plans;
		},
	});
	if (plans.isPending) return <p role="status">{t("Consultando planos…")}</p>;
	if (plans.isError)
		return (
			<p role="status">{t("Os planos estão temporariamente indisponíveis.")}</p>
		);
	return (
		<div className="space-y-4 mt-7">
			{plans.data.map((plan) => (
				<article
					className="grid gap-6 items-center md:grid-cols-[1fr_2fr] lg:grid-cols-[1fr_2fr_185px] p-5 sm:p-8 rounded-3xl border border-[#cfe7e3] bg-[#f1faf7] wrap-anywhere"
					key={plan.id}
				>
					<div>
						<h3>{displayPlan(plan)}</h3>
						<p className="text-teal-800 font-medium">
							{plan.id === freePlan ? t("Plano inicial") : price(plan)}
						</p>
					</div>
					<ul className="grid gap-4 sm:grid-cols-3">
						{categories.map((c) => (
							<li
								className="flex justify-between sm:flex-col-reverse sm:gap-1 text-[#415860] sm:border-l sm:border-[#cfe7e3] sm:pl-5"
								key={c}
							>
								{t(categoryLabels[c])}{" "}
								<strong className="text-[#102c32] sm:text-2xl tabular-nums">
									{numeric(plan[c])}
								</strong>
							</li>
						))}
					</ul>
					{plan.id === freePlan && (
						<a className="mb-cta" href="/app?cadastro=1">
							{t("Criar conta")} <ArrowUpRight size={16} />
						</a>
					)}
				</article>
			))}
			{plans.data.length > 1 && (
				<p className="text-sm text-slate-600">
					{t(
						"O cadastro começa no plano gratuito. As alterações de plano são feitas pela equipe durante o lançamento.",
					)}
				</p>
			)}
		</div>
	);
}

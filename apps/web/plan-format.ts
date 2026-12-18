import { t, locale } from "./i18n";
import { freePlan, type Plan } from "../../packages/db/platform-types";

export const displayPlan = (plan: Plan) =>
	plan.id === freePlan && plan.name === "Gratuito" ? t("Gratuito") : plan.name;
export const numeric = (n: number) => n.toLocaleString(locale);
export const price = (plan: Plan) =>
	plan.priceCents
		? t("{price} / mês", {
				price: (plan.priceCents / 100).toLocaleString(locale, {
					style: "currency",
					currency: "BRL",
				}),
			})
		: t("Sem custo");

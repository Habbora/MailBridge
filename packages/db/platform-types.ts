import type { Language } from "../core/models";

export const freePlan = "00000000-0000-4000-8000-000000000002";
export const categories = ["consultas", "alteracoes", "envios"] as const;
export type Category = (typeof categories)[number];
export const categoryLabels = {
	consultas: "Consultas",
	alteracoes: "Alterações",
	envios: "Envios",
};
export type Quotas = Record<Category, number>;
export type Plan = Quotas & { id: string; name: string; priceCents: number };
export type Footer = { enabled: boolean; text: string };
export type Footers = { platform: Footer; customer: Footer };
export type Smtp = {
	host: string;
	port: 465 | 587;
	from: string;
	user: string;
	password: string;
};
export type Subscription = {
	plan: Plan;
	used: Quotas;
	period: string;
	renews: string;
};
export type PlatformAdmin = {
	footers: Footers;
	smtp: (Omit<Smtp, "password"> & { source: "environment" | "panel" }) | null;
	queue: Record<"waiting" | "sending" | "sent" | "failed", number>;
	plans: Plan[];
	origin: string;
};
export type PlatformUser = {
	id: string;
	email: string;
	active: boolean;
	plan: string;
	used: Quotas;
};
export type Delivery = {
	to: string;
	subject: string;
	text: string;
	language?: Language;
};
export type DeliveryKind =
	"connection" | "removal" | "weekly" | "threshold" | "auth";
export type WorkerJob = Delivery & {
	id: string;
	tries: number;
	kind: DeliveryKind;
};

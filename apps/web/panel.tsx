import "./panel-locales";
import { lazy, Suspense } from "react";
import { mount } from "./mount";
import { t } from "./i18n";
import { Language } from "./Language";
import { api } from "./lib/api";
import { Dashboard } from "./Dashboard";
import type { Identity } from "./Users";
const Manager = lazy(async () => ({
	default: (await import("./Manager")).ManagerConnection,
}));

// A restored page can contain another user's data even after logout.
const root = document.getElementById("root")!;
window.addEventListener("pagehide", () => {
	root.hidden = true;
});
window.addEventListener("pageshow", (e) => {
	if (e.persisted) location.reload();
});
window.addEventListener("vite:preloadError", (event) => {
	event.preventDefault();
	const key = "mb:preload";
	try {
		if (Date.now() - Number(sessionStorage.getItem(key)) > 30000) {
			sessionStorage.setItem(key, String(Date.now()));
			location.reload();
			return;
		}
	} catch {}
	location.replace("/app?erro=1");
});

async function start() {
	const identity: Identity | null = await api("sessao");
	if (!identity) {
		location.replace("/app");
		return;
	}
	let generation = 0;
	const refresh = async () => {
		const current = ++generation;
		root.hidden = true;
		try {
			const user: Identity | null = await api("sessao");
			if (generation !== current || document.hidden) return;
			if (
				!user ||
				user.role !== identity.role ||
				user.id !== identity.id ||
				user.email !== identity.email
			) {
				location.replace("/app");
				return;
			}
			root.hidden = false;
		} catch {
			if (generation === current) location.replace("/app");
		}
	};
	document.addEventListener("visibilitychange", () => {
		if (document.hidden) {
			generation++;
			root.hidden = true;
		} else void refresh();
	});
	mount(
		location.pathname === "/app/conectar" ? (
			<>
				<div className="flex justify-end bg-slate-100 px-4 pt-3">
					<Language />
				</div>
				<Suspense fallback={<p>{t("Carregando…")}</p>}>
					<Manager />
				</Suspense>
			</>
		) : (
			<Dashboard identity={identity} />
		),
	);
}
void start().catch(() => location.replace("/app"));

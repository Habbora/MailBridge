import { t, docsUrl } from "./i18n";
import { Language } from "./Language";
import { panelPaths, pathsFor } from "./routes";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
	UsersRound,
	Bell,
	Inbox,
	Bot,
	Send,
	Activity,
	LogOut,
	RefreshCw,
	Server,
	Menu,
	X,
} from "lucide-react";
import { useDashboard } from "./useDashboard";
import { logo } from "./Logo";
import { Button } from "./components/ui/button";
import type { Identity } from "./Users";
import { api } from "./lib/api";
const tabs = [
	t("Contas"),
	t("Agentes"),
	t("Aprovações"),
	t("Atividade"),
	t("Uso e limites"),
	t("Usuários"),
	t("Avisos"),
];
const icons = [Inbox, Bot, Send, Activity, Server, UsersRound, Bell];
const Accounts = lazy(async () => ({
	default: (await import("./Accounts")).Accounts,
}));
const Agents = lazy(async () => ({
	default: (await import("./Agents")).Agents,
}));
const Approvals = lazy(async () => ({
	default: (await import("./Approvals")).Approvals,
}));
const History = lazy(async () => ({
	default: (await import("./History")).History,
}));
const Platform = lazy(async () => ({
	default: (await import("./Platform")).Platform,
}));
const Usage = lazy(async () => ({ default: (await import("./Usage")).Usage }));
const Users = lazy(async () => ({ default: (await import("./Users")).Users }));
const AdminUsers = lazy(() => import("./AdminUsers"));
const SuperAdmin = lazy(() => import("./SuperAdmin"));
const Alerts = lazy(async () => ({
	default: (await import("./Alerts")).Alerts,
}));

export function Dashboard({ identity }: { identity: Identity }) {
	const paths = pathsFor(identity.role);
	const [path, setPath] = useState(() => location.pathname);
	const params = new URLSearchParams(location.search);
	const index = paths.findIndex(
		(target, i) => target === path || panelPaths[i] === path,
	);
	const tab = index >= 0 ? index : params.has("conectar") ? 1 : 0;
	const route = index >= 0 ? path : paths[tab];
	const [menu, setMenu] = useState(false);
	const toggle = useRef<HTMLButtonElement>(null);
	const [search, setSearch] = useState("");
	const ticket = params.get("mcp");
	const controls = useDashboard(ticket ? "consent" : route.slice(5));
	const { d, error, notify, message, isFetching, refetch, key, setKey } =
		controls;
	useEffect(() => {
		function onBackOrForward() {
			setPath(location.pathname);
			setMenu(false);
			notify("");
			setKey("");
		}
		window.addEventListener("popstate", onBackOrForward);
		return () => window.removeEventListener("popstate", onBackOrForward);
	}, [notify, setKey]);
	const counts = d?.counts;
	function navigate(index: number) {
		const next = paths[index];
		if (next !== location.pathname) {
			const target = new URL(next, location.origin);
			const lang = params.get("lang");
			if (lang) target.searchParams.set("lang", lang);
			history.pushState(null, "", target);
			setPath(next);
		}
		notify("");
		setMenu(false);
		window.scrollTo(0, 0);
	}
	if (ticket) {
		if (!d) return <p>{error?.message || t("Carregando…")}</p>;
		return (
			<main className="mx-auto max-w-xl p-3 sm:p-5 wrap-anywhere">
				{message && <p role="alert">{message}</p>}
				<div className="mb-2 flex justify-end">
					<Language />
				</div>
				<Suspense fallback={<p>{t("Carregando…")}</p>}>
					<Agents data={d} controls={controls} ticket={ticket} />
				</Suspense>
			</main>
		);
	}
	const metrics = [
		[t("Caixas conectadas"), counts?.accounts],
		[t("Agentes ativos"), counts?.agents],
		[t("Para aprovar"), counts?.approvals],
		[t("Falhas no monitor"), counts?.failures],
	] as const;
	return (
		<div className="min-h-dvh lg:grid lg:grid-cols-[240px_minmax(0,1fr)]">
			<aside
				className="sticky top-0 z-10 max-h-dvh overflow-auto bg-slate-950 text-white px-4 py-2 lg:static lg:max-h-none lg:p-7 flex flex-col gap-4 lg:gap-7"
				onKeyDown={(event) => {
					if (menu && event.key === "Escape") {
						setMenu(false);
						toggle.current?.focus();
					}
				}}
			>
				<div className="flex items-center justify-between gap-2">
					{logo}
					<button
						ref={toggle}
						type="button"
						aria-expanded={menu}
						aria-controls="menu"
						onClick={() => setMenu(!menu)}
						className="flex items-center gap-2 rounded-lg px-3 min-h-11 bg-slate-800 lg:hidden"
					>
						{menu ? <X size={18} /> : <Menu size={18} />}
						{menu ? t("Fechar") : t("Menu")}
					</button>
				</div>
				<div
					id="menu"
					className={`${menu ? "flex" : "hidden"} lg:flex flex-col flex-1 gap-3 pb-2 lg:gap-7 lg:pb-0`}
				>
					<div className="text-slate-300 wrap-anywhere">
						<small className="uppercase tracking-widest">{t("Espaço")}</small>
						<p className="mt-1">{d?.name}</p>
					</div>
					<Language />
					<nav
						className="grid grid-cols-2 lg:grid-cols-1 gap-1"
						aria-label={t("Navegação principal")}
					>
						{tabs.map((name, i) => {
							const Icon = icons[i];
							return (
								<button
									key={name}
									aria-current={tab === i ? "page" : undefined}
									className={
										"flex gap-2 lg:gap-3 items-center font-medium p-2 min-h-11 lg:p-3 text-left rounded-lg " +
										(tab === i
											? "bg-teal-800 text-white"
											: "text-slate-300 hover:bg-slate-800")
									}
									onClick={() => navigate(i)}
								>
									<Icon className="shrink-0" size={18} />
									{i === 5 && identity.role === "operator"
										? t("Minha conta")
										: name}
									{i === 2 && counts && counts.approvals > 0 && (
										<b className="ml-auto">{counts.approvals}</b>
									)}
								</button>
							);
						})}
					</nav>
					<a
						href={docsUrl}
						target="_blank"
						rel="noreferrer"
						className="flex items-center max-lg:min-h-11 text-teal-200 hover:underline"
					>
						{t("Documentação ↗")}
					</a>
					<button
						className="flex gap-3 mt-auto items-center max-lg:min-h-11 text-slate-300"
						onClick={async () => {
							try {
								await api("logout");
							} finally {
								location.replace("/app");
							}
						}}
					>
						<LogOut size={18} /> {t("Sair")}
					</button>
				</div>
			</aside>
			<main className="mx-auto max-w-[1400px] w-full min-w-0 p-3 sm:p-5 md:p-9 space-y-4 sm:space-y-6">
				<header className="flex justify-between gap-2 items-center">
					<div className="min-w-0 wrap-anywhere">
						<small>
							{t("Central de e-mails")} / {d?.name}
						</small>
						<h1 className="mt-1 text-2xl sm:text-3xl">
							{route === "/app/profile" ? t("Minha conta") : tabs[tab]}
						</h1>
					</div>
					<Button
						variant="outline"
						className="shrink-0 max-sm:px-3"
						aria-label={t("Atualizar")}
						disabled={isFetching}
						onClick={() => void refetch()}
					>
						<RefreshCw className={isFetching ? "animate-spin" : ""} />{" "}
						<span className="hidden sm:inline">{t("Atualizar")}</span>
					</Button>
				</header>
				<div className="grid grid-cols-2 xl:grid-cols-4 gap-2 sm:gap-3">
					{metrics.map(([title, n], i) => {
						const Icon = icons[i];
						return (
							<button
								key={title}
								className="card text-left hover:border-teal-500 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:gap-2 max-sm:p-2.5 max-sm:rounded-xl"
								onClick={() => navigate(i === 3 ? 0 : i)}
							>
								<div className="flex items-center justify-between gap-1 text-slate-600 max-sm:text-xs">
									{title}
									<Icon size={18} className="text-teal-700 max-sm:hidden" />
								</div>
								<div className="sm:mt-2 text-lg sm:text-3xl font-semibold tabular-nums">
									{n ?? "—"}
								</div>
							</button>
						);
					})}
				</div>
				{(message || error) && (
					<div
						role="status"
						className="bg-white border-l-4 border-teal-600 p-4 wrap-anywhere"
					>
						{error?.message || message}
					</div>
				)}
				{!d && !error && <p>{t("Carregando…")}</p>}
				{d && (
					<Suspense fallback={<p>{t("Carregando…")}</p>}>
						{tab === 0 && (
							<Accounts
								data={d}
								controls={controls}
								search={search}
								setSearch={setSearch}
							/>
						)}
						{tab === 1 && <Agents data={d} controls={controls} />}
						{tab === 2 && <Approvals data={d} controls={controls} />}
						{tab === 3 && <History historico={d.historico} envios={d.envios} />}
						{tab === 5 && <Users identity={identity} />}
						{route === "/app/users" && <AdminUsers identity={identity} />}
						{tab === 4 && (
							<>
								<Platform identity={identity} />
								{route === "/app/platform" && <SuperAdmin />}
								<Usage uso={d.uso} />
							</>
						)}
						{tab === 6 && <Alerts data={d} controls={controls} />}
					</Suspense>
				)}
				{key && (
					<div
						role="dialog"
						aria-modal="true"
						className="fixed inset-0 z-20 bg-slate-950/50 grid grid-cols-1 place-items-center overflow-auto p-4"
					>
						<div className="card max-w-md w-full space-y-4">
							<h2>{t("Token do agente")}</h2>
							<p>{t("Guarde o token agora. Ele só será exibido uma vez.")}</p>
							<input
								readOnly
								aria-label={t("Token MCP")}
								value={key}
								onFocus={(e) => e.target.select()}
							/>
							<Button onClick={() => setKey("")}>
								<X />
								{t("Fechar")}
							</Button>
						</div>
					</div>
				)}
			</main>
		</div>
	);
}

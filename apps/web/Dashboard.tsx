import { useState } from "react";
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
	X,
} from "lucide-react";
import { useDashboard } from "./useDashboard";
import { logo } from "./Logo";
import { Button } from "./components/ui/button";
import { Users, type Identity } from "./Users";
import { api } from "./lib/api";
const tabs = [
	"Contas",
	"Agentes",
	"Aprovações",
	"Atividade",
	"Uso e limites",
	"Usuários",
	"Avisos",
];
const icons = [Inbox, Bot, Send, Activity, Server, UsersRound, Bell];
import { Alerts } from "./Alerts";
import { Accounts } from "./Accounts";
import { Agents } from "./Agents";
import { Approvals } from "./Approvals";
import { History } from "./History";
import { Usage } from "./Usage";
export function Dashboard({ identity }: { identity: Identity }) {
	const [tab, select] = useState(0);
	const [search, setSearch] = useState("");
	const controls = useDashboard();
	const { d, error, notify, message, isFetching, refetch, key, setKey } =
		controls;
	if (!d) return <p>{error?.message || "Carregando…"}</p>;
	const { contas, agentes, fila, historico, uso } = d;
	const ticket = new URLSearchParams(location.search).get("chatgpt");
	if (ticket)
		return (
			<main className="mx-auto max-w-xl p-5">
				{message && <p role="alert">{message}</p>}
				<Agents data={d} controls={controls} ticket={ticket} />
			</main>
		);
	const metrics = [
		["Caixas conectadas", contas.length],
		["Agentes ativos", agentes.length],
		["Para aprovar", fila.length],
		["Falhas no monitor", contas.filter((c) => c.monitor?.ok === false).length],
	];
	return (
		<div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]">
			<aside className="bg-slate-950 text-white p-5 lg:p-7 flex flex-col gap-7">
				{logo}
				<div className="text-slate-300 wrap-anywhere">
					<small className="uppercase tracking-widest">Espaço</small>
					<p className="mt-1">{d.name}</p>
				</div>
				<nav className="flex overflow-auto lg:flex-col gap-1">
					{tabs.map((t, i) => {
						const Icon = icons[i];
						return (
							<button
								key={t}
								aria-current={tab === i ? "page" : undefined}
								className={
									"flex shrink-0 gap-3 items-center font-medium p-3 rounded-lg " +
									(tab === i
										? "bg-teal-800 text-white"
										: "text-slate-300 hover:bg-slate-800")
								}
								onClick={() => {
									select(i);
									notify("");
								}}
							>
								<Icon size={18} />
								{i === 5 && identity.role === "operator" ? "Minha conta" : t}
								{i === 2 && fila.length > 0 && (
									<b className="ml-auto">{fila.length}</b>
								)}
							</button>
						);
					})}
				</nav>
				<a
					href="/docs"
					target="_blank"
					rel="noreferrer"
					className="text-teal-200 hover:underline"
				>
					Documentação ↗
				</a>
				<button
					className="flex gap-3 mt-auto text-slate-300"
					onClick={async () => {
						try {
							await api("logout");
						} finally {
							location.reload();
						}
					}}
				>
					<LogOut size={18} /> Sair
				</button>
			</aside>
			<main className="mx-auto max-w-[1400px] w-full min-w-0 p-4 md:p-9 space-y-6">
				<header className="flex justify-between gap-4 items-center flex-wrap">
					<div>
						<small>Central de e-mails / {d.name}</small>
						<h1 className="mt-1">
							{tab === 5 && identity.role === "operator"
								? "Minha conta"
								: tabs[tab]}
						</h1>
					</div>
					<Button
						variant="outline"
						disabled={isFetching}
						onClick={() => void refetch()}
					>
						<RefreshCw /> Atualizar
					</Button>
				</header>
				<div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
					{metrics.map(([title, n], i) => {
						const Icon = icons[i];
						return (
							<button
								key={title}
								className="card text-left hover:border-teal-500"
								onClick={() => select(i === 3 ? 0 : i)}
							>
								<div className="flex items-center justify-between gap-1 text-slate-600">
									{title}
									<Icon size={18} className="text-teal-700" />
								</div>
								<div className="mt-2 text-3xl font-semibold tabular-nums">
									{n}
								</div>
							</button>
						);
					})}
				</div>
				{(message || error) && (
					<div
						role="status"
						className="bg-white border-l-4 border-teal-600 p-4"
					>
						{error?.message || message}
					</div>
				)}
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
				{tab === 3 && <History historico={historico} />}
				{tab === 5 && <Users identity={identity} />}
				{tab === 4 && <Usage uso={uso} />}
				{tab === 6 && <Alerts data={d} controls={controls} />}
				{key && (
					<div
						role="dialog"
						aria-modal="true"
						className="fixed inset-0 bg-slate-950/50 grid place-items-center p-4"
					>
						<div className="card max-w-md w-full space-y-4">
							<h2>Token do agente</h2>
							<p>Guarde o token agora. Ele só será exibido uma vez.</p>
							<input
								readOnly
								aria-label="Token MCP"
								value={key}
								onFocus={(e) => e.target.select()}
							/>
							<Button onClick={() => setKey("")}>
								<X />
								Fechar
							</Button>
						</div>
					</div>
				)}
			</main>
		</div>
	);
}

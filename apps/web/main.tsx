import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
	useMutation,
} from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import {
	Mail,
	Inbox,
	Bot,
	Send,
	Activity,
	LogOut,
	RefreshCw,
	Plus,
	ShieldCheck,
	Search,
	Server,
	ArrowRight,
	X,
} from "lucide-react";
import { Button } from "./components/ui/button";
import "./style.css";

const client = new QueryClient({
	defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
async function api(token: string, path: string, data: unknown = {}) {
	const response = await fetch("/" + path, {
		method: "POST",
		headers: {
			Authorization: "Bearer " + token,
			"Content-Type": "application/json",
		},
		body: JSON.stringify(data),
	});
	const result = await response.json();
	if (!response.ok) throw Error(result.erro || "Token inválido.");
	return result;
}
const logo = (
	<div className="flex gap-3 items-center text-xl font-bold tracking-tight">
		<span className="bg-teal-600 rounded-xl text-white p-2">
			<Mail />
		</span>{" "}
		MailBridge
	</div>
);
function App() {
	const [token, setToken] = useState("");
	const login = useForm<{ token: string }>();
	const auth = useMutation({
		mutationFn: async ({ token }: { token: string }) => {
			const key = token.trim();
			client.setQueryData(["estado"], await api(key, "estado"));
			login.reset();
			setToken(key);
		},
	});
	if (token) return <Dashboard token={token} />;
	return (
		<main className="min-h-screen grid place-items-center p-5 bg-slate-100">
			<form
				className="card max-w-md w-full p-8 gap-6"
				onSubmit={login.handleSubmit((v) => auth.mutate(v))}
			>
				{logo}
				<div>
					<h1>Central de e-mails</h1>
					<p className="mt-2 text-slate-500">
						Use o token do seu espaço para gerenciar caixas e agentes.
					</p>
				</div>
				<label>
					Token administrativo
					<input
						type="password"
						required
						autoComplete="current-password"
						{...login.register("token")}
					/>
				</label>
				{auth.error && <p role="alert">{auth.error.message}</p>}
				<Button disabled={auth.isPending}>
					Entrar <ArrowRight />
				</Button>
			</form>
		</main>
	);
}
const tabs = ["Contas", "Agentes", "Aprovações", "Atividade", "Uso e limites"];
const icons = [Inbox, Bot, Send, Activity, Server];
const hosts = {
	Umbler: "imap.umbler.com",
	UOL: "imap.uol.com.br",
	Gmail: "imap.gmail.com",
	Outro: "",
};
const date = (s: string) => new Date(s).toLocaleString("pt-BR");
import type { DashboardState } from "../../packages/core/models";
function Dashboard({ token }: { token: string }) {
	const [tab, select] = useState(0),
		[search, setSearch] = useState(""),
		[key, setKey] = useState(""),
		[message, notify] = useState("");
	const {
		data: d,
		refetch,
		isFetching,
		error,
	} = useQuery<DashboardState>({
		queryKey: ["estado"],
		queryFn: () => api(token, "estado"),
		refetchInterval: 60000,
	});
	const mail = useForm({
		defaultValues: {
			host: hosts.Umbler,
			email: "",
			senha: "",
			smtp: "",
			porta: "587",
			provedor: "Umbler",
		},
	});
	const oauth = useForm<{ email: string; provider: string }>();
	const agent = useForm<{
		nome: string;
		ler: boolean;
		anexos: boolean;
		enviar: boolean;
		contas: string[];
	}>({
		defaultValues: { contas: [], ler: false, anexos: false, enviar: false },
	});
	const action = useMutation({
		mutationFn: async ({ path, data }: { path: string; data: unknown }) =>
			api(token, path, data),
		onSuccess: (r, v) => {
			if (v.path === "agente") {
				setKey(r.chave);
				agent.reset();
			}
			if (v.path === "conta") mail.reset();
			notify(
				r.total !== undefined
					? "Conexão confirmada • " + r.total + " mensagens na INBOX"
					: "Operação concluída.",
			);
		},
		onError: (e) => notify(e.message),
		onSettled: () => {
			void refetch();
		},
	});
	const run = (path: string, data: unknown) => {
		notify("");
		action.mutate({ path, data });
	};
	const busy = action.isPending;
	if (!d) return <p>{error?.message || "Carregando…"}</p>;
	const { contas, agentes, fila, historico, uso } = d;
	const filtered = contas.filter((c) =>
		(c.email + " " + c.host).toLowerCase().includes(search.toLowerCase()),
	);
	const remove = (item) => {
		if (
			confirm(
				item.email
					? "Desconectar a conta e remover as autorizações associadas?"
					: "Revogar o token do agente?",
			)
		)
			run("remover", { id: item.id });
	};
	const email = (id: string) => contas.find((c) => c.id === id)?.email;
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
								{t}
								{i === 2 && fila.length > 0 && (
									<b className="ml-auto">{fila.length}</b>
								)}
							</button>
						);
					})}
				</nav>
				<button
					className="flex gap-3 mt-auto text-slate-300"
					onClick={() => location.reload()}
				>
					<LogOut size={18} /> Sair
				</button>
			</aside>
			<main className="mx-auto max-w-[1400px] w-full min-w-0 p-4 md:p-9 space-y-6">
				<header className="flex justify-between gap-4 items-center flex-wrap">
					<div>
						<small>Central de e-mails / {d.name}</small>
						<h1 className="mt-1">{tabs[tab]}</h1>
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
					<div className="grid xl:grid-cols-[1fr_340px] gap-5 items-start">
						<section className="card">
							<div className="flex justify-between flex-wrap gap-2 mb-4">
								<h2>Caixas de entrada</h2>
								<small>Monitoramento a cada 5 min</small>
							</div>
							<label className="relative mb-4">
								<Search
									size={16}
									className="absolute left-3 top-3 text-slate-400"
								/>
								<input
									aria-label="Buscar contas"
									placeholder="Buscar e-mail ou servidor"
									className="pl-9!"
									value={search}
									onChange={(e) => setSearch(e.target.value)}
								/>
							</label>
							{!filtered.length && (
								<div className="text-center py-16 text-slate-500">
									<Inbox className="mx-auto mb-3 text-teal-700" size={32} />
									{search
										? "Nenhuma conta encontrada."
										: "Conecte a primeira caixa de e-mail."}
								</div>
							)}
							{filtered.map((c) => (
								<article key={c.id} className="row">
									<div className="flex-1 min-w-44">
										<b>{c.email}</b>
										<p className="text-slate-500 my-1">
											{c.host} · {c.provider || "Senha"} ·{" "}
											{c.smtp ? "SMTP " + c.smtp : "Sem SMTP"}
										</p>
										<small>
											{c.monitor
												? date(c.monitor.quando)
												: "Aguardando monitor"}
										</small>
									</div>
									<span
										className={
											c.monitor?.ok ? "text-teal-700" : "text-amber-700"
										}
									>
										{c.monitor?.ok
											? c.monitor.total +
												" mensagens" +
												(c.monitor.novos ? " • Novos IDs" : "")
											: "Verificar"}
									</span>
									<div>
										<Button
											variant="outline"
											disabled={busy}
											onClick={() => run("teste", { id: c.id })}
										>
											Testar
										</Button>
										<Button
											variant="destructive"
											disabled={busy}
											onClick={() => remove(c)}
										>
											Desconectar
										</Button>
									</div>
								</article>
							))}
						</section>
						<div className="space-y-5">
							<form
								className="card"
								onSubmit={mail.handleSubmit((v) => run("conta", v))}
							>
								<h2>Conectar conta</h2>
								<label>
									Provedor
									<select
										{...mail.register("provedor", {
											onChange: (e) =>
												mail.setValue("host", hosts[e.target.value]),
										})}
									>
										{Object.keys(hosts).map((h) => (
											<option key={h}>{h}</option>
										))}
									</select>
								</label>
								<label>
									Servidor IMAP · TLS 993
									<input required {...mail.register("host")} />
								</label>
								<label>
									E-mail
									<input required type="email" {...mail.register("email")} />
								</label>
								<label>
									Senha IMAP ou de aplicativo
									<input
										required
										autoComplete="new-password"
										type="password"
										{...mail.register("senha")}
									/>
								</label>
								<label>
									Servidor SMTP opcional
									<input {...mail.register("smtp")} />
								</label>
								<label>
									Porta SMTP
									<select {...mail.register("porta")}>
										<option value="587">587 · STARTTLS</option>
										<option value="465">465 · TLS</option>
									</select>
								</label>
								<small>
									Confira os servidores antes de enviar as credenciais.
								</small>
								<Button disabled={busy}>
									<Plus /> Testar IMAP e adicionar
								</Button>
							</form>
							<form
								className="card"
								onSubmit={oauth.handleSubmit(async (v) => {
									const w = window.open("about:blank", "_blank");
									if (!w) return notify("Permita a abertura de uma nova aba.");
									w.opener = null;
									try {
										w.location = (await api(token, "oauth", v)).url;
										notify("Após autorizar, clique em Atualizar.");
									} catch {
										w.close();
										notify("Confira a configuração OAuth.");
									}
								})}
							>
								<h2>OAuth 2.0</h2>
								<label>
									Provedor OAuth
									<select {...oauth.register("provider")}>
										<option value="google">Google</option>
										<option value="microsoft">Microsoft</option>
									</select>
								</label>
								<label>
									E-mail OAuth
									<input required type="email" {...oauth.register("email")} />
								</label>
								<small>Configurados: {d.oauth.join(", ") || "nenhum"}</small>
								<Button variant="outline">Autorizar em nova aba</Button>
							</form>
						</div>
					</div>
				)}
				{tab === 1 && (
					<div className="grid xl:grid-cols-[1fr_360px] gap-5 items-start">
						<section className="card">
							<h2>Agentes MCP</h2>
							<p className="mb-5 text-slate-500">{location.origin}/mcp</p>
							{!agentes.length && <p>Nenhum agente autorizado.</p>}
							{agentes.map((a) => (
								<div className="row" key={a.id}>
									<div className="flex-1">
										<b>{a.nome}</b>
										<p>{a.contas.map(email).join(", ")}</p>
										<small>
											Envelopes {a.ler && " · Leitura"}{" "}
											{a.anexos && " · Anexos"} {a.enviar && " · Propostas"}
										</small>
									</div>
									<Button
										variant="destructive"
										disabled={busy}
										onClick={() => remove(a)}
									>
										Revogar
									</Button>
								</div>
							))}
						</section>
						<form
							className="card"
							onSubmit={agent.handleSubmit((v) => {
								if (!v.contas.length) return notify("Selecione uma conta.");
								run("agente", v);
							})}
						>
							<h2>Autorizar agente</h2>
							<label>
								Nome do agente
								<input required maxLength={80} {...agent.register("nome")} />
							</label>
							<b>Caixas permitidas</b>
							<small>Inclui consulta de totais, assuntos e remetentes.</small>
							<div className="space-y-3 max-h-56 overflow-auto">
								{contas.map((c) => (
									<label className="check" key={c.id}>
										<input
											type="checkbox"
											value={c.id}
											{...agent.register("contas")}
										/>
										{c.email}
									</label>
								))}
							</div>
							<b>Permissões adicionais</b>
							{(["ler", "anexos", "enviar"] as const).map((field, i) => (
								<label key={field} className="check">
									<input type="checkbox" {...agent.register(field)} />
									{
										[
											"Ler corpo das mensagens",
											"Listar e baixar anexos",
											"Propor envios e respostas",
										][i]
									}
								</label>
							))}
							<Button disabled={busy || !contas.length}>
								<ShieldCheck />
								Gerar token MCP
							</Button>
						</form>
					</div>
				)}
				{tab === 2 && (
					<section className="card">
						<h2>Envios para aprovação</h2>
						{!fila.length && <p className="mt-4">Nenhum envio pendente.</p>}
						{fila.map((draft) => (
							<article
								className="border-t border-slate-200 mt-4 pt-4 space-y-3 wrap-anywhere"
								key={draft.id}
							>
								<small>
									{agentes.find((a) => a.id === draft.agente)?.nome} ·{" "}
									{email(draft.conta)} via{" "}
									{contas.find((c) => c.id === draft.conta)?.smtp}
								</small>
								<h2>Para {draft.para}</h2>
								<b>{draft.assunto}</b>
								<p className="whitespace-pre-wrap py-3">{draft.texto}</p>
								<Button
									disabled={busy}
									onClick={() =>
										confirm("Enviar agora para " + draft.para + "?") &&
										run("decidir", { id: draft.id, aprovar: true })
									}
								>
									Aprovar e enviar
								</Button>
								<Button
									variant="destructive"
									disabled={busy}
									onClick={() =>
										run("decidir", { id: draft.id, aprovar: false })
									}
								>
									Descartar
								</Button>
							</article>
						))}
					</section>
				)}
				{tab === 3 && (
					<section className="card">
						<h2>Últimas operações</h2>
						{!historico.length && (
							<p className="mt-4">Sem operações registradas.</p>
						)}
						{historico.map((h, i) => (
							<div key={i} className="row">
								<small>{date(h.quando)}</small>
								<b>{h.agente}</b>
								<span>{h.acao}</span>
								{h.conta}
								<span className="ml-auto">{h.ok ? "OK" : "Falha"}</span>
							</div>
						))}
					</section>
				)}
				{tab === 4 && (
					<section className="card">
						<h2>Consumo do espaço</h2>
						<p className="my-4">
							Por minuto · {uso.limites.agente} chamadas e{" "}
							{uso.limites.proposta} propostas por agente · {uso.limites.conta}{" "}
							consultas por caixa
						</p>
						<p>
							{uso.ativas}/{uso.limites.simultaneas} conexões · {uso.entradas}{" "}
							itens em cache por até {uso.limites.ttl} s
						</p>
						{[
							"Consultas IMAP",
							"Acertos de cache",
							"Consultas agrupadas",
							"Bloqueios",
						].map((x, i) => (
							<div className="row justify-between" key={x}>
								{x}
								<b>
									{
										[uso.consultas, uso.acertos, uso.agrupadas, uso.bloqueios][
											i
										]
									}
								</b>
							</div>
						))}
					</section>
				)}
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
createRoot(document.getElementById("root")!).render(
	<QueryClientProvider client={client}>
		<App />
	</QueryClientProvider>,
);

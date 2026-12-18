import { t } from "./i18n";
import { Check, Copy, Download, ExternalLink, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "./components/ui/button";

export function ChatGPTSetup({
	endpoint,
	hasMailbox,
}: {
	endpoint: string;
	hasMailbox: boolean;
}) {
	const [copied, setCopied] = useState("");
	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(""), 2000);
		return () => clearTimeout(timer);
	}, [copied]);
	async function copy(label: string, value: string) {
		try {
			await navigator.clipboard.writeText(value);
			setCopied(label);
		} catch {
			setCopied("");
			window.prompt(t("Selecione e copie o texto"), value);
		}
	}
	function field(
		label: string,
		value: string,
		action = t("Copiar {field}", { field: label }),
	) {
		const done = copied === label;
		return (
			<div className="flex items-center justify-between gap-2 py-2.5">
				<div className="min-w-0">
					<p className="text-xs font-medium text-slate-500">{label}</p>
					<p className="mt-1 select-all wrap-anywhere text-[13px] sm:text-sm">
						{value}
					</p>
				</div>
				<Button
					type="button"
					variant="ghost"
					className="shrink-0 px-2 text-teal-800 sm:w-24"
					aria-label={action}
					title={action}
					onClick={() => copy(label, value)}
				>
					{done ? <Check /> : <Copy />}
					<span className="hidden sm:inline">
						{done ? t("Copiado") : t("Copiar")}
					</span>
				</Button>
			</div>
		);
	}
	return (
		<section className="card space-y-4" aria-label={t("ChatGPT na web")}>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<h2>{t("ChatGPT na web")}</h2>
				<Button asChild>
					<a
						href="https://chatgpt.com/plugins"
						target="_blank"
						rel="noreferrer"
					>
						{t("Abrir plugins do ChatGPT")} <ExternalLink />
					</a>
				</Button>
			</div>
			{!hasMailbox && (
				<p className="text-amber-800">
					{t("Antes de autorizar o ChatGPT, conecte uma caixa em")}{" "}
					<b>{t("Contas")}</b>.
				</p>
			)}
			<p>
				{t(
					"Em Plugins, clique em + e escolha Adicionar servidor MCP personalizado. Copie os dados abaixo.",
				)}
			</p>
			<p className="text-slate-600 lg:hidden">
				{t(
					"Faça o cadastro na versão web do ChatGPT. Se a opção não aparecer no celular, use um computador para concluir essa etapa.",
				)}
			</p>
			<p className="text-xs text-teal-800">
				{t("As ferramentas MCP usam nomes em inglês em todos os idiomas.")}
			</p>
			<div className="divide-y divide-slate-200 rounded-xl border border-slate-200 px-3 sm:px-4">
				<div className="flex flex-wrap items-center gap-3 py-3">
					<img
						src="/mailbridge.png"
						width="36"
						height="36"
						className="rounded-lg"
						alt=""
					/>
					<div className="flex-1">
						<p className="font-medium">{t("Ícone (opcional)")}</p>
						<small>PNG · 256 × 256 px</small>
					</div>
					<Button asChild variant="ghost" className="px-2 text-teal-800">
						<a href="/mailbridge.png" download="mailbridge.png">
							<Download /> {t("Baixar ícone")}
						</a>
					</Button>
				</div>
				{field(t("Nome"), "MailBridge")}
				{field(
					t("Descrição (opcional)"),
					t(__PLUGIN_DESCRIPTION__),
					t("Copiar descrição"),
				)}
				{field(
					t("Conexão · URL do servidor"),
					endpoint,
					t("Copiar URL do MCP"),
				)}
				<div className="py-3">
					<p className="text-xs font-medium text-slate-500">
						{t("Autenticação")}
					</p>
					<p className="mt-1 flex items-center gap-1.5 font-semibold text-teal-800">
						<LockKeyhole size={15} /> OAuth
					</p>
					<p className="mt-1 text-slate-600">
						{t(
							"Mantenha o registro dinâmico (DCR) detectado pelo ChatGPT. Deixe o Client ID, o segredo e o token em branco.",
						)}
					</p>
				</div>
				<details className="py-3">
					<summary className="cursor-pointer font-medium">
						{t("Configurações avançadas de OAuth")}
					</summary>
					<div className="mt-2 divide-y divide-slate-100">
						{field(
							t("URL de autorização"),
							location.origin + "/api/oauth/authorize",
						)}
						{field(t("URL do token"), location.origin + "/api/oauth/token")}
						{field(
							t("URL de registro dinâmico"),
							location.origin + "/api/oauth/register",
						)}
						{field(t("Escopo padrão"), "mailbridge")}
						{field(
							t("Client ID (somente no modo manual)"),
							"mailbridge-chatgpt",
							t("Copiar Client ID do ChatGPT"),
						)}
					</div>
				</details>
			</div>
			<p className="sr-only" role="status">
				{copied && t("Valor copiado para a área de transferência.")}
			</p>
			{location.protocol !== "https:" && (
				<p className="text-amber-800">
					{t(
						"O ChatGPT precisa de uma URL HTTPS pública. Abra o painel pelo endereço público antes de copiar a URL.",
					)}
				</p>
			)}
			<p>
				{t(
					"Confira o endereço e o aviso de riscos. Se confiar no servidor, marque Entendo e quero continuar e escolha Criar como plugin. Instale e conecte o plugin. No MailBridge, selecione as caixas, as pastas e as permissões e clique em Autorizar ChatGPT.",
				)}
			</p>
			<p>
				{t(
					"Se já tiver uma conexão, refaça a autorização para liberar novas pastas ou ações. Revise as propostas em Aprovações.",
				)}
			</p>
		</section>
	);
}

export function PluginDownload() {
	const { data: version } = useQuery({
		queryKey: ["plugin-version"],
		initialData: __PLUGIN_VERSION__,
		refetchInterval: 60_000,
		refetchOnWindowFocus: true,
		queryFn: async ({ signal }) => {
			const response = await fetch("/plugin-version.txt", {
				cache: "no-store",
				signal,
			});
			if (!response.ok) throw Error(t("Versão indisponível"));
			const value = (await response.text()).trim();
			if (!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(value))
				throw Error(t("Versão inválida"));
			return value;
		},
	});
	return (
		<section className="card space-y-3">
			<div className="flex items-center justify-between gap-2">
				<h2>{t("Plugin em ZIP")}</h2>
				<span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-medium">
					v{version}
				</span>
			</div>
			<p>
				{t(
					"Se o aplicativo aceitar plugins em ZIP, importe o arquivo e conecte pelo navegador. Ele usa OAuth com registro dinâmico em",
				)}{" "}
				<span className="wrap-anywhere">{__PLUGIN_URL__}</span>.
			</p>
			<Button asChild variant="outline" className="w-full">
				<a
					href={`/mailbridge-plugin.zip?v=${version}`}
					download={`mailbridge-plugin-v${version}.zip`}
				>
					<Download /> {t("Baixar plugin v{version} (ZIP)", { version })}
				</a>
			</Button>
			{version !== __PLUGIN_VERSION__ && (
				<p role="status" className="text-teal-800">
					{t(
						"Nova versão do ZIP disponível. Se importou o arquivo, atualize-o no aplicativo para receber as novas instruções.",
					)}
				</p>
			)}
			<p className="text-slate-600">
				{t(
					"Quem conectou pela URL recebe as atualizações do servidor. Se as ferramentas não aparecerem, atualize a lista no ChatGPT pela web.",
				)}
			</p>
		</section>
	);
}

import { t, docsUrl } from "./i18n";
import { Language } from "./Language";
import { useState } from "react";
import {
	ArrowUpRight,
	ArrowRight,
	Check,
	ChevronRight,
	Mail,
	ShieldCheck,
	Send,
	FolderOpen,
	KeyRound,
	Paperclip,
	LockKeyhole,
	Menu,
	X,
	Plus,
	Trash2,
} from "lucide-react";
import { logo } from "./Logo";
import { PublicPlans } from "./PublicPlans";
import "./landing.css";

const examples = [
	{
		label: t("Pessoal"),
		email: "ana@exemplo.com",
		icon: Mail,
		access: [true, true, false, false, false],
		hint: t(
			"O agente pode resumir sua caixa, consultar anexos e buscar mensagens.",
		),
	},
	{
		label: t("Comercial"),
		email: "vendas@exemplo.com",
		icon: Send,
		access: [true, true, true, true, true],
		hint: t(
			"O agente pode enviar e-mails diretamente e organizar as mensagens da equipe.",
		),
	},
	{
		label: t("Financeiro"),
		email: "contas@exemplo.com",
		icon: FolderOpen,
		access: [true, false, false, true, false],
		hint: t(
			"Você confere o texto e o destinatário de cada proposta antes do envio.",
		),
	},
];
const faq = [
	[
		t("Preciso passar minha senha para a IA?"),
		t(
			"Você informa as credenciais na página segura do MailBridge ou autoriza a conexão pelo provedor. Confira os servidores indicados antes de conectar a caixa. O agente recebe apenas o acesso que você conceder.",
		),
	],
	[
		t("Posso conectar mais de uma caixa?"),
		t(
			"Sim. Um agente pode ter permissões diferentes para cada caixa e para cada pasta. Você pode revogar uma autorização em Agentes.",
		),
	],
	[
		t("Onde ficam os e-mails apagados?"),
		t(
			"Por padrão, cada autorização com acesso à lixeira usa uma pasta separada no seu webmail. Você pode restaurar os e-mails mesmo após revogar o acesso. O MailBridge não oferece exclusão permanente pelo MCP.",
		),
	],
	[
		t("Como conecto o ChatGPT?"),
		t(
			"No painel, abra Agentes e copie os dados do servidor MCP. No ChatGPT, adicione o servidor personalizado com OAuth e escolha as caixas e ações na página de autorização.",
		),
	],
	[
		t("Como funciona o consumo?"),
		t(
			"Consultas, alterações e envios têm franquias mensais separadas. Ao atingir o limite de uma categoria, as demais continuam disponíveis. O lançamento não exige cartão.",
		),
	],
];
function Demo() {
	const [index, pick] = useState(2);
	const choice = examples[index];
	return (
		<div className="mb-demo">
			<div className="mb-demotop">
				<span>
					<ShieldCheck size={19} /> {t("Permissões do agente")}
				</span>
				<small>{t("Demonstração")}</small>
			</div>
			<div className="mb-switch">
				{examples.map(({ icon: Icon, label }, i) => (
					<button
						key={label}
						aria-pressed={index === i}
						onClick={() => pick(i)}
					>
						<Icon size={15} />
						{label}
					</button>
				))}
			</div>
			<div className="mb-box">
				<div className="mb-address">
					<Mail size={17} />
					{choice.email}
				</div>
				{[
					t("Ler e pesquisar"),
					t("Acessar anexos"),
					t("Organizar pastas"),
					t("Propor envios"),
					t("Enviar sem aprovação"),
				].map((label, i) => (
					<div className="mb-perm" key={label}>
						{label}
						<span className={choice.access[i] ? "yes" : ""}>
							{choice.access[i] ? (
								<>
									<Check size={14} /> {t("Permitido")}
								</>
							) : (
								<>
									<LockKeyhole size={12} /> {t("Bloqueado")}
								</>
							)}
						</span>
					</div>
				))}
			</div>
			<div className="mb-hint" aria-live="polite">
				<ShieldCheck size={19} />
				{choice.hint}
			</div>
		</div>
	);
}
export function Landing() {
	const [open, toggle] = useState(false);
	return (
		<div className="mb-site">
			<header className="mb-nav mb-wrap">
				<a href="/" aria-label="MailBridge">
					{logo}
				</a>
				<nav className={open ? "shown" : ""} onClick={() => toggle(false)}>
					<a href="#recursos">{t("Recursos")}</a>
					<a href="#planos">{t("Planos")}</a>
					<a href={docsUrl}>{t("Documentação")}</a>
					<a href="#duvidas">{t("Dúvidas")}</a>
				</nav>
				<div>
					<Language compact />
					<a href="/app">{t("Entrar")}</a>
					<a className="mb-cta" href="/app?cadastro=1">
						{t("Criar conta")} <ArrowUpRight size={16} />
					</a>
					<button
						className="mb-menu"
						aria-expanded={open}
						aria-label={t("Menu de navegação")}
						onClick={() => toggle(!open)}
					>
						{open ? <X /> : <Menu />}
					</button>
				</div>
			</header>
			<main>
				<section className="mb-hero mb-wrap">
					<div>
						<div className="mb-brow">
							<span /> {t("E-mail para agentes de IA")}
						</div>
						<h1>
							{t("Seu e-mail na IA.")}
							<br />
							<em>{t("Você no controle.")}</em>
						</h1>
						<p>
							{t(
								"Conecte suas caixas ao ChatGPT, Dot ou Codex. Escolha o que cada agente pode ler, organizar e enviar em cada conta.",
							)}
						</p>
						<div className="mb-actions">
							<a href="/app?cadastro=1" className="mb-cta">
								{t("Criar conta grátis")} <ArrowRight size={18} />
							</a>
							<a className="mb-cta light" href="/app?conectar=1">
								{t("Conectar ao ChatGPT")} <ChevronRight size={16} />
							</a>
						</div>
						<div className="mb-note">
							<KeyRound size={16} /> {t("Suas credenciais ficam fora do chat.")}
						</div>
					</div>
					<div className="mb-pad">
						<Demo />
					</div>
				</section>
				<div className="mb-providers">
					<div className="mb-wrap">
						<span>{t("Conecte via IMAP")}</span>
						<b>Gmail</b>
						<b>Outlook</b>
						<b>Yahoo!</b>
						<b>UOL</b>
						<b>BOL</b>
						<b>Umbler</b>
						<span>{t("e outros provedores")}</span>
					</div>
				</div>
				<section className="mb-wrap mb-section" id="recursos">
					<div className="mb-brow">{t("Como funciona")}</div>
					<h2>{t("Uma ponte entre a caixa de entrada e a conversa.")}</h2>
					<div className="mb-features">
						{(
							[
								[
									Paperclip,
									t("Encontre o que importa"),
									t(
										"Busque por pasta, data, assunto ou remetente. Leia mensagens e consulte anexos com acessos separados.",
									),
								],
								[
									Send,
									t("Revise antes de enviar"),
									t(
										"Receba propostas de resposta no painel. Ative o envio direto só para as caixas que quiser automatizar.",
									),
								],
								[
									Trash2,
									t("Recupere mensagens"),
									t(
										"Use uma lixeira virtual por autorização. A pasta continua acessível no seu webmail depois da revogação.",
									),
								],
							] as const
						).map(([Icon, title, copy]) => (
							<article key={title}>
								<Icon size={24} />
								<h3>{title}</h3>
								<p>{copy}</p>
							</article>
						))}
					</div>
					<div className="mb-band">
						<div>
							<h3>{t("Já usa um cliente MCP?")}</h3>
							<p>
								{t("Baixe o plugin ou consulte o guia de conexão por OAuth.")}
							</p>
						</div>
						<div className="mb-actions">
							<a href={docsUrl + "/mcp"}>{t("Guia MCP ↗")}</a>
							<a className="mb-cta light" href="/mailbridge-plugin.zip">
								{t("Baixar plugin")} <ArrowUpRight size={16} />
							</a>
						</div>
					</div>
				</section>
				<section id="planos" className="mb-wrap mb-section">
					<div className="mb-brow">{t("Planos")}</div>
					<h2>{t("Franquias mensais por usuário.")}</h2>
					<p className="mb-sub">
						{t(
							"Acompanhe consultas, alterações e envios separadamente. Sem cobrança durante o lançamento.",
						)}
					</p>
					<PublicPlans />
				</section>
				<section id="duvidas" className="mb-wrap mb-section mb-faq">
					<h2>{t("Perguntas frequentes")}</h2>
					<div>
						{faq.map(([q, a]) => (
							<details key={q}>
								<summary>
									{q}
									<Plus size={20} />
								</summary>
								<p>{a}</p>
							</details>
						))}
					</div>
				</section>
			</main>
			<footer className="mb-wrap">
				{logo}
				<a href={docsUrl}>{t("Documentação")}</a>
				<a href="/app">{t("Acessar painel ↗")}</a>
			</footer>
		</div>
	);
}

import { t } from "./i18n";
import { useState, useRef, useEffect, useId, type ReactNode } from "react";
import type {
	DashboardState,
	ProviderTemplate,
} from "../../packages/core/models";
import { Button } from "./components/ui/button";
import type { Controls } from "./useDashboard";
import { api } from "./lib/api";
export function Dialog({
	title,
	close,
	controls,
	children,
}: {
	title: string;
	close: () => void;
	controls: Controls;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		ref.current?.showModal();
	}, []);
	return (
		<dialog
			ref={ref}
			aria-label={title}
			className="m-auto w-[calc(100%-1.5rem)] max-w-xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto overscroll-contain max-sm:scroll-pt-20 rounded-2xl p-4 sm:p-6 backdrop:bg-slate-950/50 text-slate-800 wrap-anywhere"
			onCancel={(e) => {
				e.preventDefault();
				if (!controls.busy) close();
			}}
		>
			<header className="flex justify-between items-center gap-2 mb-4 max-sm:sticky max-sm:-top-4 max-sm:z-10 max-sm:bg-white max-sm:py-1">
				<h2>{title}</h2>
				<Button variant="ghost" disabled={controls.busy} onClick={close}>
					{t("Fechar")}
				</Button>
			</header>
			{children}
			{controls.message && (
				<p role="status" className="mt-3">
					{controls.message}
				</p>
			)}
		</dialog>
	);
}
type Settings = { host: string; smtp?: string; porta?: number };
export function ServerFields({ settings }: { settings?: Settings }) {
	return (
		<>
			<label>
				{t("Servidor IMAP · TLS 993")}
				<input
					name="host"
					required
					inputMode="url"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					defaultValue={settings?.host ?? ""}
				/>
			</label>
			<div className="grid gap-3 sm:grid-cols-[1fr_140px]">
				<label>
					{t("Servidor SMTP opcional")}
					<input
						name="smtp"
						inputMode="url"
						autoCapitalize="none"
						autoCorrect="off"
						spellCheck={false}
						defaultValue={settings?.smtp ?? ""}
					/>
				</label>
				<label>
					{t("Porta SMTP")}
					<select name="porta" defaultValue={settings?.porta ?? 587}>
						<option value="587">587 · STARTTLS</option>
						<option value="465">465 · TLS</option>
					</select>
				</label>
			</div>
		</>
	);
}
export function ImapUsernameField({ defaultValue }: { defaultValue?: string }) {
	const hint = useId();
	return (
		<div className="space-y-1">
			<label>
				{t("Usuário IMAP")}
				<input
					type="text"
					name="usuario"
					defaultValue={defaultValue}
					maxLength={254}
					pattern={"[^\\p{Cc}\\u202a-\\u202e\\u2066-\\u2069]*"}
					title={t("Use até 254 caracteres, sem caracteres de controle.")}
					placeholder={t("Ex. joao ou EMPRESA\\joao")}
					autoCapitalize="none"
					autoCorrect="off"
					autoComplete="off"
					spellCheck={false}
					aria-describedby={hint}
				/>
			</label>
			<small id={hint} className="block">
				{t(
					"Opcional. Use o login do provedor, com ou sem @. Se deixar em branco, o IMAP e o SMTP usarão o e-mail da caixa.",
				)}
			</small>
		</div>
	);
}
export function AccountForm({
	account,
	controls,
	done,
}: {
	account?: DashboardState["contas"][number];
	controls: Controls;
	done?: () => void;
}) {
	const models = controls.d?.modelos ?? [];
	const [selected, select] = useState<ProviderTemplate>();
	const [failure, setFailure] = useState("");
	const feedback = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (failure) feedback.current?.scrollIntoView({ block: "nearest" });
	}, [failure]);
	const current = models.find((m) => m.id === selected?.id);
	if (account?.provider)
		return (
			<div className="space-y-4">
				<p>
					{account.email} · {account.provider}
				</p>
				<p>
					{t(
						"Os servidores são definidos pelo serviço OAuth. Autorize novamente esta conta para renovar as credenciais e manter os agentes.",
					)}
				</p>
				<Button
					onClick={async () => {
						const win = window.open("about:blank", "_blank");
						if (!win)
							return controls.notify(t("Permita a abertura de uma nova aba."));
						win.opener = null;
						try {
							win.location = (
								await api("oauth", {
									provider: account.provider,
									email: account.email,
								})
							).url;
							controls.notify(
								t("Após autorizar, feche esta janela e clique em Atualizar."),
							);
						} catch {
							win.close();
							controls.notify(t("Confira a configuração OAuth."));
						}
					}}
				>
					{t("Autorizar novamente")}
				</Button>
			</div>
		);
	return (
		<form
			className={account ? "" : "card"}
			onSubmit={(e) => {
				e.preventDefault();
				const form = e.currentTarget;
				const data = Object.fromEntries(new FormData(form));
				data.usuario = String(data.usuario ?? "").trim();
				if (
					account &&
					(data.email !== account.email ||
						data.host !== account.host ||
						(data.usuario || data.email) !==
							(account.usuario || account.email)) &&
					!confirm(
						t(
							"Trocar o e-mail, o usuário IMAP ou o servidor IMAP apaga os avisos e filtros desta conta. Continuar?",
						),
					)
				)
					return;
				setFailure("");
				controls.run(
					account ? "conta/editar" : "conta",
					{ ...data, id: account?.id },
					() => {
						form.reset();
						done?.();
					},
					setFailure,
				);
			}}
		>
			{!account && <h2>{t("Conectar conta")}</h2>}
			<label>
				{t("Provedor")}
				<select
					value={current?.id ?? ""}
					onChange={(e) => {
						select(models.find((m) => m.id === e.target.value));
						setFailure("");
						for (const name of ["usuario", "senha"]) {
							const input = e.currentTarget.form?.elements.namedItem(name);
							if (input instanceof HTMLInputElement) input.value = "";
						}
					}}
				>
					<option value="">
						{account
							? t("Configuração atual")
							: models.length
								? t("Selecionar provedor")
								: t("Configuração manual")}
					</option>
					{models.map((m) => (
						<option key={m.id} value={m.id}>
							{m.nome}
						</option>
					))}
				</select>
			</label>
			{!models.length && (
				<small>
					{t(
						"Cadastre um modelo em Provedores ou preencha os servidores manualmente.",
					)}
				</small>
			)}
			<ServerFields
				key={JSON.stringify(current) ?? "manual"}
				settings={current ?? account}
			/>
			<label>
				{t("E-mail")}
				<input
					name="email"
					required
					type="email"
					maxLength={254}
					placeholder={t("joao@example.com")}
					autoCapitalize="none"
					autoCorrect="off"
					autoComplete="email"
					spellCheck={false}
					defaultValue={account?.email}
				/>
			</label>
			<ImapUsernameField defaultValue={account?.usuario} />
			<label>
				{t("Senha IMAP ou de aplicativo")}
				<input
					name="senha"
					type="password"
					autoComplete="new-password"
					required={!account}
					placeholder={account ? t("Em branco para manter a senha") : ""}
				/>
			</label>
			<small>
				{account
					? t(
							"Para trocar o e-mail, o usuário IMAP ou os servidores, revogue o acesso dos agentes a esta caixa e informe a senha novamente.",
						)
					: t(
							"Confira os servidores antes de enviar as credenciais. Ao conectar, o MailBridge envia um aviso de segurança para esta caixa usando o SMTP da instalação ou da própria conta. Sem SMTP, o aviso não será enviado.",
						)}
			</small>
			<Button disabled={controls.busy}>
				{account ? t("Testar IMAP e salvar") : t("Testar IMAP e adicionar")}
			</Button>
			{failure && (
				<div
					role="alert"
					ref={feedback}
					className="mt-3 rounded-lg bg-amber-50 p-3 text-sm leading-relaxed text-amber-950"
				>
					{failure}
					{!account && (
						<a
							href="#historico-conexoes"
							className="block mt-2 font-medium underline"
						>
							{t("Ver histórico de conexões")}
						</a>
					)}
				</div>
			)}
		</form>
	);
}

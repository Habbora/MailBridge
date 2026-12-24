import { t, locale } from "./i18n";
import { useEffect, useState, type FormEvent } from "react";
import {
	Clock3,
	CheckCircle2,
	LockKeyhole,
	ShieldCheck,
	Server,
	XCircle,
} from "lucide-react";
import type { ProviderTemplate } from "../../packages/core/models";
import { ImapUsernameField } from "./AccountForm";
import { BoxEditor, readOnly } from "./BoxPermissions";
import { Button } from "./components/ui/button";
import { api } from "./lib/api";
import { logo } from "./Logo";

type Preview = {
	agente: string;
	provedor: ProviderTemplate;
	oauth?: "google" | "microsoft";
	expiraEm: string;
};

export function ManagerConnection() {
	const [codigo] = useState(() => location.hash.slice(1));
	const [preview, setPreview] = useState<Preview>();
	const [result, setResult] = useState<{
		title: string;
		message: string;
		success?: boolean;
	}>();
	const [password, setPasswordMode] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [share, setShare] = useState(false);
	const [rights, setRights] = useState(readOnly);
	useEffect(() => {
		let active = true;
		if (!/^[a-f0-9]{64}$/.test(codigo)) {
			setResult({
				title: t("Link incompleto"),
				message: t("Abra o link completo que o agente enviou."),
			});
			return;
		}
		api("gerenciador/previa", { codigo })
			.then((details: Preview) => {
				if (active) setPreview(details);
			})
			.catch((e: Error) => {
				if (active)
					setResult({ title: t("Link indisponível"), message: e.message });
			});
		return () => {
			active = false;
		};
	}, [codigo]);
	useEffect(() => {
		if (!preview || busy || result) return;
		const timer = window.setTimeout(
			() => {
				setResult({
					title: t("Link expirado"),
					message: t("Peça ao agente um novo link para conectar esta caixa."),
				});
			},
			Math.max(0, Date.parse(preview.expiraEm) - Date.now()),
		);
		return () => window.clearTimeout(timer);
	}, [preview, busy, result]);
	useEffect(() => {
		if (result && location.hash)
			history.replaceState(history.state, "", location.pathname);
	}, [result]);
	const oauth = preview?.oauth && !password;
	async function submit(event?: FormEvent<HTMLFormElement>) {
		event?.preventDefault();
		if (busy || !preview) return;
		setBusy(true);
		setError("");
		try {
			if (!event) {
				await api("gerenciador/cancelar", { codigo });
				setResult({
					title: t("Conexão cancelada"),
					message: t("O link foi invalidado. Nenhuma caixa foi conectada."),
				});
				return;
			}
			const form = new FormData(event.currentTarget);
			const drafts = String(form.get("rascunhos") ?? "").trim();
			const trash = String(form.get("lixeira") ?? "").trim();
			const folders = String(form.get("pastas") ?? "")
				.split("\n")
				.map((s) => s.trim());
			const pastas = [
				...new Set(["INBOX", ...folders, drafts, trash].filter(Boolean)),
			];
			if (
				share &&
				(pastas.length > 100 ||
					pastas.some((p) => /[*%\p{Cc}]|MBVault-/iu.test(p)) ||
					[drafts, trash].some((path) => path.toUpperCase() === "INBOX") ||
					(drafts && drafts === trash))
			) {
				setError(
					t(
						"Confira as pastas. Use até 100 caminhos diferentes e escolha pastas especiais distintas da entrada.",
					),
				);
				return;
			}
			// Never place credentials in component state or the query cache.
			const secret = event.currentTarget.elements.namedItem("senha");
			if (secret instanceof HTMLInputElement) secret.value = "";
			const response = await api(
				oauth ? "gerenciador/oauth" : "gerenciador/conectar",
				{
					codigo,
					confirmar: form.has("confirmar"),
					email: String(form.get("email")).trim(),
					...(!oauth && {
						usuario: String(form.get("usuario") ?? "").trim() || undefined,
						senha: form.get("senha"),
					}),
					...(share && {
						permissoes: rights,
						pastas,
						...((drafts || trash) && {
							especiais: {
								rascunhos: drafts || undefined,
								lixeira: trash || undefined,
							},
						}),
					}),
				},
			);
			if (response.url) {
				location.replace(response.url);
				return;
			}
			setResult({
				success: true,
				title: t("Caixa conectada"),
				message:
					(share
						? t("O agente recebeu as permissões selecionadas.") + " "
						: t("A caixa está no seu painel. O agente não recebeu acesso.") +
							" ") + (response.mensagemAviso ? t(response.mensagemAviso) : ""),
			});
		} catch (e) {
			setError(
				e instanceof Error
					? e.message
					: t("Não foi possível concluir a operação."),
			);
		} finally {
			setBusy(false);
		}
	}

	return (
		<main className="min-h-dvh bg-slate-50 px-3 py-6 sm:py-10">
			<div className="mx-auto max-w-xl space-y-5 wrap-anywhere">
				{logo}
				{result ? (
					<section className="card space-y-4" role="status">
						{result.success ? (
							<CheckCircle2 className="size-8 text-teal-700" />
						) : (
							<XCircle className="size-8 text-slate-500" />
						)}
						<h1>{result.title}</h1>
						<p>{result.message}</p>
						<Button asChild>
							<a href="/app">{t("Ir ao painel")}</a>
						</Button>
					</section>
				) : !preview ? (
					<p role="status">{t("Verificando o link…")}</p>
				) : (
					<form className="card sm:p-7" onSubmit={submit}>
						<header className="space-y-2">
							<div className="flex gap-2 text-teal-800 items-center text-xs font-medium">
								<Clock3 size={15} />{" "}
								{t("Uso único · até {time}", {
									time: new Date(preview.expiraEm).toLocaleTimeString(locale, {
										hour: "2-digit",
										minute: "2-digit",
									}),
								})}
							</div>
							<h1>{t("Conectar uma caixa")}</h1>
							<p>
								{t("O agente")}{" "}
								<b>
									<bdi>{preview.agente}</bdi>
								</b>{" "}
								{t("preparou a conexão com")}{" "}
								<b>
									<bdi>{preview.provedor.nome}</bdi>
								</b>
								.
							</p>
						</header>
						<fieldset disabled={busy} className="min-w-0 space-y-4">
							<section className="space-y-3 rounded-xl bg-slate-50 p-4 border border-slate-200">
								<div className="flex gap-2 items-center font-semibold">
									<Server size={17} /> {t("Servidores da caixa")}
								</div>
								<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
									<dt>IMAP</dt>
									<dd className="font-mono">
										{preview.provedor.host}:993 · TLS
									</dd>
									<dt>SMTP</dt>
									<dd className="font-mono">
										{preview.provedor.smtp
											? preview.provedor.smtp +
												":" +
												preview.provedor.porta +
												(preview.provedor.porta === 465
													? " · TLS"
													: " · STARTTLS")
											: t("Desativado")}
									</dd>
								</dl>
								<p className="text-slate-600">
									{t(
										"Confira os endereços na documentação do provedor. O MailBridge usará suas credenciais nesses servidores.",
									)}
								</p>
								<label className="check">
									<input type="checkbox" name="confirmar" required />{" "}
									{t("Reconheço e autorizo estes servidores.")}
								</label>
							</section>
							<label>
								{t("E-mail da caixa")}
								<input
									name="email"
									type="email"
									maxLength={254}
									required
									placeholder={t("joao@example.com")}
									autoCapitalize="none"
									autoCorrect="off"
									spellCheck={false}
									autoComplete={oauth ? "username" : "email"}
								/>
							</label>
							{!oauth && (
								<>
									<ImapUsernameField />
									<label>
										{t("Senha IMAP ou de aplicativo")}
										<input
											name="senha"
											type="password"
											required
											maxLength={2048}
											autoComplete="new-password"
										/>
									</label>
								</>
							)}
							{preview.oauth && (
								<Button
									type="button"
									variant="outline"
									onClick={() => setPasswordMode(!password)}
								>
									{password ? t("Usar OAuth") : t("Usar senha de aplicativo")}
								</Button>
							)}
							<div className="flex items-start gap-2 text-sm text-teal-800">
								<LockKeyhole size={16} className="mt-0.5 shrink-0" />
								{t("Sua senha e seus tokens de acesso ficam fora do chat.")}
							</div>
							<section className="space-y-3 border-t border-slate-200 pt-4">
								<h2 className="flex gap-2 items-center">
									<ShieldCheck size={19} /> {t("Acesso do agente")}
								</h2>
								<label className="check">
									<input
										type="checkbox"
										checked={share}
										onChange={(e) => setShare(e.target.checked)}
									/>{" "}
									{t("Permitir que o agente use esta caixa")}
								</label>
								{share ? (
									<>
										<BoxEditor
											smtp={!!preview.provedor.smtp}
											value={rights}
											onChange={setRights}
										/>
										<details className="rounded-lg border border-slate-200 p-3">
											<summary className="font-medium cursor-pointer">
												{t("Pastas autorizadas · INBOX")}
											</summary>
											<div className="grid gap-3 mt-4">
												<label>
													{t("Outras pastas, uma por linha")}
													<textarea
														className="border border-slate-300 rounded-lg p-2.5 w-full text-base font-normal"
														rows={3}
														name="pastas"
														placeholder={t("Arquivo\nEnviados")}
													/>
												</label>
												{rights.rascunhos && (
													<label>
														{t("Pasta de rascunhos")}
														<input
															maxLength={512}
															name="rascunhos"
															placeholder={t("Ex. Drafts")}
														/>
													</label>
												)}
												{!rights.lixeiraVirtual &&
													(rights.apagar || rights.restaurar) && (
														<label>
															{t("Lixeira real")}
															<input
																maxLength={512}
																name="lixeira"
																placeholder={t("Ex. Trash")}
															/>
														</label>
													)}
												<small>
													{t(
														"Use os caminhos exatos no servidor. A pasta de entrada e as pastas especiais informadas aqui serão incluídas.",
													)}
												</small>
											</div>
										</details>
										{rights.criarPastas === "automatica" && (
											<label className="check text-amber-900">
												<input type="checkbox" required />{" "}
												{t(
													"Autorizo o agente a criar pastas nos caminhos indicados sem aprovação no painel.",
												)}
											</label>
										)}
										{rights.autoMover && (
											<label className="check text-amber-900">
												<input type="checkbox" required />{" "}
												{t(
													"Autorizo o agente a mover mensagens entre pastas sem aprovação no painel.",
												)}
											</label>
										)}
										{rights.autoApagar && (
											<label className="check text-amber-900">
												<input type="checkbox" required />{" "}
												{t(
													"Autorizo o agente a mover mensagens para a lixeira sem aprovação no painel.",
												)}
											</label>
										)}
										{rights.autoEnviar && (
											<label className="check text-amber-900">
												<input type="checkbox" required />{" "}
												{t(
													"Autorizo o envio de e-mails sem aprovação no painel.",
												)}
											</label>
										)}
									</>
								) : (
									<p className="text-slate-600">
										{t(
											"Somente o resultado da conexão será informado ao agente.",
										)}
									</p>
								)}
							</section>
						</fieldset>
						{error && (
							<p className="text-rose-700" role="alert">
								{error}
							</p>
						)}
						<div className="flex gap-2 flex-col-reverse sm:flex-row sm:justify-end">
							<Button
								variant="ghost"
								type="button"
								onClick={() => submit()}
								disabled={busy}
							>
								{t("Cancelar")}
							</Button>
							<Button disabled={busy}>
								{busy
									? t("Aguarde…")
									: oauth
										? t("Autorizar com {provider}", {
												provider:
													preview.oauth === "google" ? "Google" : "Microsoft",
											})
										: t("Testar e conectar")}
							</Button>
						</div>
					</form>
				)}
			</div>
		</main>
	);
}

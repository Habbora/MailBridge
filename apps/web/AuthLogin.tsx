import { t, docsUrl } from "./i18n";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Fingerprint, MailCheck } from "lucide-react";
import { logo } from "./Logo";
import { api } from "./lib/api";
import { Button } from "./components/ui/button";
import type { Identity } from "./Users";
import {
	authRequest,
	authOptions,
	passkeyClient,
	providers,
	social,
	type Provider,
} from "./AuthClient";
export { restoreAuthTarget } from "./AuthClient";
const titles = {
	login: t("Central de e-mails"),
	primeiro: t("Primeiro acesso"),
	token: t("Acesso administrativo"),
	cadastro: t("Criar conta"),
	recuperar: t("Recuperar acesso"),
	confirmar: t("Confirmar e-mail"),
	redefinir: t("Redefinir senha"),
	enviado: t("Confira seu e-mail"),
	feito: t("Tudo pronto"),
};
type Mode = keyof typeof titles;
const params = new URLSearchParams(location.search);
const initial: Mode = params.has("confirmar")
	? "confirmar"
	: params.has("redefinir")
		? "redefinir"
		: params.has("cadastro")
			? "cadastro"
			: "login";
export function AuthLogin({
	onSuccess,
}: {
	onSuccess: (user: Identity) => void;
}) {
	const client = useQueryClient();
	const [mode, setMode] = useState<Mode>(initial);
	const [message, setMessage] = useState("");
	const optionsQuery = useQuery({
		queryKey: ["auth-options"],
		queryFn: authOptions,
		retry: 1,
	});
	const options = optionsQuery.data;
	const signup = mode === "cadastro",
		login = mode === "login",
		first = mode === "primeiro",
		reset = mode === "redefinir",
		confirming = mode === "confirmar";
	const note = mode === "enviado" || mode === "feito";
	const auth = useMutation({
		gcTime: 0,
		mutationFn: async (input: FormData | Provider | "passkey") => {
			if (typeof input === "string") {
				if (input !== "passkey") return social(input);
				const auth = await passkeyClient();
				const result = await auth.signIn.passkey();
				if (result.error)
					throw Error(
						t(
							"Não foi possível usar a chave de acesso. Tente novamente ou entre com sua senha.",
						),
					);
			} else {
				const email = input.get("email"),
					password = input.get("password"),
					newPassword = input.get("newPassword"),
					confirm = input.get("confirm"),
					token = input.get("token");
				for (const key of ["password", "newPassword", "confirm", "token"])
					input.delete(key);
				if (
					(signup || reset || first) &&
					(first ? newPassword : password) !== confirm
				)
					throw Error(t("As senhas não coincidem. Confira a confirmação."));
				if (first && newPassword === password)
					throw Error(t("A nova senha deve ser diferente da senha inicial."));
				if (mode === "recuperar") {
					await authRequest("recuperar", { email });
					setMessage(
						t(
							"Se houver uma conta verificada para esse e-mail, você receberá um link para criar uma nova senha. O link vale por 30 minutos.",
						),
					);
					setMode("enviado");
					return;
				}
				if (confirming || reset) {
					await authRequest(mode, { codigo: location.hash.slice(1), password });
					history.replaceState(null, "", "/app");
					setMessage(
						reset
							? t("Senha atualizada. Entre com sua nova senha.")
							: t(
									"E-mail confirmado. Você já pode acessar o painel. Se iniciou uma conexão, volte à aba original e entre para continuar.",
								),
					);
					setMode("feito");
					return;
				}
				if (mode === "token") await api("token", {}, String(token).trim());
				else {
					const response = await api(first ? "login" : mode, {
						email,
						password,
						...(first && { newPassword }),
					});
					if (response.changePassword) {
						setMode("primeiro");
						return;
					}
					if (response.pendente) {
						setMessage(
							t(
								"Se o endereço estiver disponível, enviaremos um link de confirmação válido por 30 minutos. Abra o link e confirme com a senha do MailBridge. Depois, volte aqui e entre.",
							),
						);
						setMode("enviado");
						return;
					}
				}
			}
			const user = await api("sessao");
			if (!user)
				throw Error(t("Não foi possível abrir sua sessão. Entre novamente."));
			client.clear();
			client.setQueryData(["sessao"], user);
			if (location.pathname === "/app") {
				const target = new URL(location.href);
				target.searchParams.delete("cadastro");
				target.searchParams.delete("erro");
				history.replaceState(null, "", target);
			}
			onSuccess(user);
		},
	});
	const change = (next: Mode) => {
		auth.reset();
		setMode(next);
	};
	const socialOptions = options?.provedores ?? [];
	const available = options?.smtp || options?.local;
	return (
		<main className="min-h-dvh grid place-items-center p-3 sm:p-5 bg-slate-100">
			<form
				className="card w-full max-w-md p-5 sm:p-8 gap-4"
				key={first ? "login" : mode}
				onSubmit={(event) => {
					event.preventDefault();
					if (!note && (!signup || available))
						auth.mutate(new FormData(event.currentTarget));
				}}
			>
				<a
					href="/"
					className="self-start"
					aria-label={t("MailBridge · Página inicial")}
				>
					{logo}
				</a>
				<div>
					<h1>{titles[mode]}</h1>
					<p className="mt-2 text-slate-600">
						{first
							? t("Troque a senha inicial antes de entrar.")
							: note
								? message
								: mode === "token"
									? t("Use o token administrativo do espaço.")
									: signup
										? t(
												"Crie seu espaço pessoal e conecte suas caixas de e-mail.",
											)
										: mode === "recuperar"
											? t(
													"Informe o e-mail verificado da sua conta do MailBridge.",
												)
											: confirming
												? t(
														"Para confirmar seu endereço, use a senha que escolheu ao criar sua conta do MailBridge.",
													)
												: reset
													? t(
															"Escolha uma nova senha para acessar o MailBridge.",
														)
													: params.get("next") === "conectar"
														? t(
																"Entre com a conta que autorizou o agente para conectar sua caixa.",
															)
														: params.has("mcp")
															? t(
																	"Entre ou crie uma conta para autorizar a conexão MCP.",
																)
															: t("Entre com sua conta do MailBridge.")}
					</p>
				</div>
				{login && params.has("erro") && (
					<p role="alert" className="text-rose-700">
						{t(
							"Não foi possível entrar pelo provedor. Se já tem conta, entre com a senha e vincule o provedor em Minha conta.",
						)}
					</p>
				)}
				{signup && !available ? (
					<p
						role="status"
						className="rounded-lg bg-amber-50 p-3 text-amber-900"
					>
						{optionsQuery.isPending
							? t("Verificando as opções de cadastro…")
							: optionsQuery.isError
								? t(
										"Não foi possível consultar as opções de cadastro. Atualize a página e tente novamente.",
									)
								: t(
										"O cadastro por e-mail está temporariamente indisponível. O administrador precisa configurar o SMTP da plataforma para enviar as confirmações.",
									)}
						{!!socialOptions.length &&
							" " + t("Você pode continuar com um dos provedores abaixo.")}
					</p>
				) : note ? (
					<MailCheck className="size-9 text-teal-700" />
				) : mode === "token" ? (
					<label>
						{t("Token administrativo")}
						<input type="password" name="token" required autoComplete="off" />
					</label>
				) : (
					<>
						{(signup || login || first || mode === "recuperar") && (
							<label>
								{login || first ? t("E-mail ou usuário") : t("E-mail")}
								<input
									name="email"
									type={login || first ? "text" : "email"}
									required
									autoComplete="username"
									maxLength={254}
								/>
							</label>
						)}
						{mode !== "recuperar" && (
							<label>
								{first
									? t("Senha inicial")
									: signup || confirming
										? t("Senha do MailBridge")
										: reset
											? t("Nova senha")
											: t("Senha")}
								<input
									name="password"
									type="password"
									required
									minLength={signup || reset ? 12 : undefined}
									maxLength={256}
									autoComplete={
										signup || reset ? "new-password" : "current-password"
									}
								/>
							</label>
						)}
						{first && (
							<label>
								{t("Nova senha")}
								<input
									type="password"
									name="newPassword"
									required
									minLength={12}
									maxLength={256}
									autoComplete="new-password"
								/>
							</label>
						)}
						{(signup || reset || first) && (
							<>
								<small className="-mt-3">
									{t(
										"Use pelo menos 12 caracteres e uma senha diferente da senha do seu e-mail.",
									)}
								</small>
								<label>
									{t("Confirmar senha")}
									<input
										name="confirm"
										type="password"
										required
										maxLength={256}
										autoComplete="new-password"
									/>
								</label>
							</>
						)}
					</>
				)}
				{auth.error && (
					<p role="alert" className="text-rose-700">
						{auth.error.message}
					</p>
				)}
				{!note && (!signup || available) && (
					<Button disabled={auth.isPending}>
						{auth.isPending
							? t("Aguarde…")
							: first
								? t("Salvar e entrar")
								: signup
									? t("Criar conta")
									: mode === "recuperar"
										? t("Enviar link")
										: confirming
											? t("Confirmar e-mail")
											: reset
												? t("Salvar nova senha")
												: t("Entrar")}{" "}
						<ArrowRight />
					</Button>
				)}
				{login && options?.smtp && (
					<button
						type="button"
						className="text-teal-800 font-medium hover:underline"
						onClick={() => change("recuperar")}
					>
						{t("Esqueci minha senha")}
					</button>
				)}
				{(login || signup) && options?.habilitado && (
					<div className="border-t border-slate-200 pt-4 grid gap-2">
						{login && !!window.PublicKeyCredential && (
							<Button
								type="button"
								variant="outline"
								disabled={auth.isPending}
								onClick={() => auth.mutate("passkey")}
							>
								<Fingerprint /> {t("Entrar com chave de acesso")}
							</Button>
						)}
						{socialOptions.map((p) => (
							<Button
								variant="outline"
								key={p}
								type="button"
								disabled={auth.isPending}
								onClick={() => auth.mutate(p)}
							>
								{t("Continuar com {provider}", { provider: providers[p] })}
							</Button>
						))}
					</div>
				)}
				{login ? (
					<div className="grid gap-2">
						<Button
							type="button"
							variant="outline"
							disabled={auth.isPending}
							onClick={() => change("cadastro")}
						>
							{t("Criar conta")}
						</Button>
						<Button
							type="button"
							variant="ghost"
							disabled={auth.isPending}
							onClick={() => change("token")}
						>
							{t("Usar token administrativo")}
						</Button>
					</div>
				) : (
					<Button
						type="button"
						variant="ghost"
						disabled={auth.isPending}
						onClick={() => {
							if (confirming || reset || mode === "feito") {
								location.replace("/app");
								return;
							}
							change("login");
						}}
					>
						{mode === "token" ? t("Usar e-mail e senha") : t("Voltar ao login")}
					</Button>
				)}
				<a className="text-center text-teal-800 hover:underline" href={docsUrl}>
					{t("Documentação e integrações")}
				</a>
			</form>
		</main>
	);
}

import { t } from "./i18n";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Fingerprint, Laptop, Smartphone, ShieldCheck } from "lucide-react";
import { Button } from "./components/ui/button";
import { date } from "./lib/api";
import {
	authRequest,
	authOptions,
	providers,
	passkeyClient,
	social,
	type Provider,
} from "./AuthClient";

type Security = {
	verificado: boolean;
	senha: boolean;
	provedores: Provider[];
	sessoes: {
		id: string;
		userAgent: string;
		createdAt: string;
		expiresAt: string;
		atual: boolean;
	}[];
};
type Key = { id: string; name?: string; createdAt: string };
function Device({ agent }: { agent: string }) {
	const device = [
		["iPhone", "iPhone"],
		["iPad", "iPad"],
		["Android", "Android"],
		["Windows", "Windows"],
		["Mac", "macOS"],
		["Linux", "Linux"],
	].find(([id]) => agent?.includes(id))?.[1];
	const browser = [
		["Edg/", "Edge"],
		["Firefox/", "Firefox"],
		["Chrome/", "Chrome"],
		["Safari/", "Safari"],
	].find(([id]) => agent?.includes(id))?.[1];
	return (
		<span className="inline-flex items-center gap-2">
			{/Android|iPhone|iPad/.test(agent) ? (
				<Smartphone size={17} />
			) : (
				<Laptop size={17} />
			)}
			<b>{[device, browser].filter(Boolean).join(" · ") || t("Navegador")}</b>
		</span>
	);
}
export function AuthSecurity() {
	const options = useQuery({
		queryKey: ["auth-options"],
		queryFn: authOptions,
	}).data;
	const profile = useQuery<Security>({
		queryKey: ["seguranca"],
		queryFn: () => authRequest("seguranca"),
		enabled: !!options?.habilitado,
		retry: false,
	});
	const keys = useQuery<Key[]>({
		queryKey: ["passkeys"],
		queryFn: () => authRequest("passkey/list-user-passkeys"),
		enabled: !!profile.data,
	});
	const change = useMutation({
		mutationFn: async (action: () => Promise<string>) => action(),
		onSuccess: () => {
			void profile.refetch();
			void keys.refetch();
		},
	});
	if (!options?.habilitado) return null;
	if (profile.error) return <p role="alert">{profile.error.message}</p>;
	const data = profile.data;
	if (!data) return <p>{t("Consultando dispositivos…")}</p>;
	const busy = change.isPending;
	return (
		<>
			<section className="card space-y-4">
				<h2 className="flex items-center gap-2">
					<ShieldCheck size={20} className="text-teal-700" />
					{t("Segurança da conta")}
				</h2>
				{change.error && (
					<p role="alert" className="text-rose-700">
						{change.error.message}
					</p>
				)}
				{change.data && (
					<p role="status" className="text-teal-800">
						{change.data}
					</p>
				)}
				{data.verificado ? (
					<p>
						{t("E-mail confirmado.")}{" "}
						{data.senha
							? ""
							: t(
									"Para definir sua primeira senha, use a recuperação de acesso na tela de login.",
								)}
					</p>
				) : (
					<div className="flex items-center gap-4 flex-wrap">
						<p>
							{t(
								"Confirme seu e-mail para recuperar o acesso caso esqueça a senha.",
							)}
						</p>
						<Button
							variant="outline"
							disabled={!options.smtp || busy}
							onClick={() =>
								change.mutate(async () => {
									await authRequest("verificar", {});
									return t("Confira seu e-mail para concluir a verificação.");
								})
							}
						>
							{t("Enviar confirmação")}
						</Button>
						{!options.smtp && (
							<small>
								{t("O envio de confirmações ainda não foi configurado.")}
							</small>
						)}
					</div>
				)}
				{options.provedores.length > 0 && (
					<div>
						<h3 className="font-semibold mb-1">{t("Contas vinculadas")}</h3>
						<p className="text-slate-600 mb-3">
							{t(
								"Vincule uma conta com o mesmo e-mail para entrar no painel. O provedor não terá acesso às suas caixas.",
							)}
						</p>
						{options.provedores.map((p) => {
							const linked = data.provedores.includes(p);
							return (
								<div key={p} className="row">
									<b className="mr-auto">{providers[p]}</b>
									<Button
										disabled={busy}
										variant={linked ? "ghost" : "outline"}
										onClick={() => {
											if (
												linked &&
												!confirm(
													t("Remover o acesso com {provider}?", {
														provider: providers[p],
													}),
												)
											)
												return;
											change.mutate(async () => {
												if (!linked) {
													await social(p, true);
													return "";
												}
												await authRequest("desvincular", { provider: p });
												return t("Acesso removido.");
											});
										}}
									>
										{linked
											? t("Desvincular {provider}", { provider: providers[p] })
											: t("Vincular {provider}", { provider: providers[p] })}
									</Button>
								</div>
							);
						})}
					</div>
				)}
			</section>
			<section className="card space-y-3">
				<h2 className="flex items-center gap-2">
					<Fingerprint size={20} className="text-teal-700" />
					{t("Chaves de acesso")}
				</h2>
				<p className="text-slate-600">
					{t(
						"Entre usando biometria, PIN ou chave de segurança do dispositivo.",
					)}
				</p>
				{window.PublicKeyCredential ? (
					<form
						className="flex sm:flex-row sm:items-end"
						onSubmit={(e) => {
							e.preventDefault();
							const form = e.currentTarget;
							const name = String(new FormData(form).get("name") || "").trim();
							change.mutate(async () => {
								const client = await passkeyClient();
								const result = await client.passkey.addPasskey({
									name: name || undefined,
								});
								if (result.error)
									throw Error(
										t(
											"Não foi possível cadastrar a chave. Entre novamente e confirme no seu dispositivo.",
										),
									);
								form.reset();
								return t("Chave de acesso cadastrada.");
							});
						}}
					>
						<label>
							{t("Nome da chave")}
							<input
								name="name"
								placeholder={t("Ex. Meu celular")}
								maxLength={64}
							/>
						</label>
						<Button disabled={busy}>{t("Adicionar chave")}</Button>
					</form>
				) : (
					<p>
						{t("Seu navegador não oferece chaves de acesso neste endereço.")}
					</p>
				)}
				{keys.error && <p role="alert">{keys.error.message}</p>}
				{keys.data?.map((key) => (
					<div key={key.id} className="row">
						<div className="mr-auto">
							<b>{key.name || t("Chave de acesso")}</b>
							<p>{date(key.createdAt)}</p>
						</div>
						<Button
							variant="destructive"
							disabled={busy}
							onClick={() => {
								if (confirm(t("Remover esta chave de acesso?")))
									change.mutate(async () => {
										await authRequest("passkey/delete-passkey", { id: key.id });
										return t("Chave de acesso removida.");
									});
							}}
						>
							{t("Remover chave")}
						</Button>
					</div>
				))}
			</section>
			<section className="card space-y-2">
				<h2>{t("Dispositivos conectados")}</h2>
				{data.sessoes.map((s) => (
					<div className="row" key={s.id}>
						<div className="mr-auto">
							<Device agent={s.userAgent} />
							<p>{t("Entrada em {date}", { date: date(s.createdAt) })}</p>
							<small>
								{t("Expira em {date}", { date: date(s.expiresAt) })}
							</small>
						</div>
						{s.atual ? (
							<span className="text-teal-800 font-medium">
								{t("Este dispositivo")}
							</span>
						) : (
							<Button
								variant="destructive"
								disabled={busy}
								onClick={() =>
									change.mutate(async () => {
										await authRequest("revogar", { id: s.id });
										return t("Sessão encerrada.");
									})
								}
							>
								{t("Encerrar sessão")}
							</Button>
						)}
					</div>
				))}
			</section>
		</>
	);
}

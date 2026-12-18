import { t } from "./i18n";
import { Button } from "./components/ui/button";
import { AccountForm } from "./AccountForm";
import { api } from "./lib/api";
import { type Controls } from "./useDashboard";
export function Connect({
	controls,
	providers,
}: {
	controls: Controls;
	providers: string[];
}) {
	const { notify, oauth } = controls;
	return (
		<div id="conectar-conta" className="min-w-0 scroll-mt-4 space-y-5">
			<AccountForm controls={controls} />
			<form
				className="card"
				onSubmit={oauth.handleSubmit(async (v) => {
					const w = window.open("about:blank", "_blank");
					if (!w) return notify(t("Permita a abertura de uma nova aba."));
					w.opener = null;
					try {
						w.location = (await api("oauth", v)).url;
						notify(t("Após autorizar, clique em Atualizar."));
					} catch {
						w.close();
						notify(t("Confira a configuração OAuth."));
					}
				})}
			>
				<h2>OAuth 2.0</h2>
				<label>
					{t("Provedor OAuth")}
					<select {...oauth.register("provider")}>
						<option value="google">Google</option>
						<option value="microsoft">Microsoft</option>
					</select>
				</label>
				<label>
					{t("E-mail OAuth")}
					<input required type="email" {...oauth.register("email")} />
				</label>
				<small>
					{t("Configurados")}: {providers.join(", ") || t("nenhum")}
				</small>
				<small>
					{t(
						"Ao conectar uma nova caixa, o MailBridge envia um aviso de segurança para ela.",
					)}
				</small>
				<Button variant="outline">{t("Autorizar em nova aba")}</Button>
			</form>
		</div>
	);
}

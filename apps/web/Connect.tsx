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
		<div className="space-y-5">
			<AccountForm controls={controls} />
			<form
				className="card"
				onSubmit={oauth.handleSubmit(async (v) => {
					const w = window.open("about:blank", "_blank");
					if (!w) return notify("Permita a abertura de uma nova aba.");
					w.opener = null;
					try {
						w.location = (await api("oauth", v)).url;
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
				<small>Configurados: {providers.join(", ") || "nenhum"}</small>
				<Button variant="outline">Autorizar em nova aba</Button>
			</form>
		</div>
	);
}

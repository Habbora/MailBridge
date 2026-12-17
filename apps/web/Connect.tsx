import { Button } from "./components/ui/button";
import { Plus } from "lucide-react";
import { api } from "./lib/api";
import { hosts, type Controls } from "./useDashboard";
export function Connect({
	token,
	controls,
	providers,
}: {
	token: string;
	controls: Controls;
	providers: string[];
}) {
	const { busy, run, notify, mail, oauth } = controls;
	return (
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
							onChange: (e) => mail.setValue("host", hosts[e.target.value]),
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
				<small>Confira os servidores antes de enviar as credenciais.</small>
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
				<small>Configurados: {providers.join(", ") || "nenhum"}</small>
				<Button variant="outline">Autorizar em nova aba</Button>
			</form>
		</div>
	);
}

import { t } from "./i18n";
import { useState } from "react";
import { api } from "./lib/api";
import { Button } from "./components/ui/button";
import { AuthSecurity } from "./AuthSecurity";
import { NewPassword } from "./NewPassword";

export type Identity = {
	role: string;
	id?: string;
	email?: string;
};

export function Users({ identity }: { identity: Identity }) {
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	async function changePassword(form: HTMLFormElement) {
		setPending(true);
		setError("");
		try {
			await api("senha", Object.fromEntries(new FormData(form)));
			location.replace("/app");
		} catch (e) {
			setError((e as Error).message);
			setPending(false);
		} finally {
			form.reset();
		}
	}
	return (
		<section className="space-y-5">
			{identity.email && (
				<div className="card">
					<h2 className="wrap-anywhere">{identity.email}</h2>
					{identity.role === "super" ? (
						<p>
							{t("Superadministrador · Credenciais configuradas no Dokploy")}
						</p>
					) : (
						<form
							className="mt-3 max-w-md"
							onSubmit={(e) => {
								e.preventDefault();
								void changePassword(e.currentTarget);
							}}
						>
							<label>
								{t("Senha atual")}
								<input
									required
									name="current"
									type="password"
									autoComplete="current-password"
								/>
							</label>
							<NewPassword />
							<Button disabled={pending}>{t("Alterar senha e sair")}</Button>
						</form>
					)}
				</div>
			)}
			{identity.id && <AuthSecurity />}
			{error && <p role="alert">{error}</p>}
		</section>
	);
}

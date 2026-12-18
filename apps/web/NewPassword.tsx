import { t } from "./i18n";

export function NewPassword() {
	return (
		<label>
			{t("Nova senha")}
			<input
				required
				type="password"
				name="password"
				minLength={12}
				maxLength={256}
				autoComplete="new-password"
				placeholder={t("Mínimo de 12 caracteres")}
			/>
		</label>
	);
}

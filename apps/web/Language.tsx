import { Languages } from "lucide-react";
import {
	languages,
	languageList,
	locale,
	setLanguage,
	type Locale,
	t,
} from "./i18n";
export function Language({ compact = false }: { compact?: boolean }) {
	return (
		<label
			className={"mb-language" + (compact ? " compact" : "")}
			title={t("Idioma")}
		>
			<Languages size={17} aria-hidden />
			<span aria-hidden>
				{compact ? languages[locale].short : languages[locale].name}
			</span>
			<select
				aria-label={t("Idioma")}
				value={locale}
				onChange={(e) => setLanguage(e.target.value as Locale)}
			>
				{languageList.map((code) => (
					<option key={code} lang={code} value={code}>
						{languages[code].name}
					</option>
				))}
			</select>
		</label>
	);
}

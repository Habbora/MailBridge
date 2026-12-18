import * as landing from "./locales/landing";

import * as shared from "./locales/public";

type Dictionary = Record<string, string>;
export const languages = {
	"pt-BR": {
		name: "Português (Brasil)",
		short: "PT",
		messages: {} as Dictionary,
		docs: "/docs",
	},
	en: {
		name: "English",
		short: "EN",
		messages: {
			...landing.en,
			...shared.en,
		} as Dictionary,
		docs: "/docs/en",
	},
	"es-ES": {
		name: "Español (España)",
		short: "ES",
		messages: {
			...landing.es,
			...shared.es,
		} as Dictionary,
		docs: "/docs/es",
	},
};
export type Locale = keyof typeof languages;
export const languageList = Object.keys(languages) as Locale[];
const storage = "mailbridge.locale";
function matchLanguage(input: string | null | undefined) {
	const value = input?.toLowerCase();
	return (
		languageList.find((code) => code.toLowerCase() === value) ??
		languageList.find((code) => code.split("-")[0] === value?.split("-")[0])
	);
}
export function chooseLanguage(
	candidates: readonly (string | null | undefined)[],
): Locale {
	for (const candidate of candidates) {
		const match = matchLanguage(candidate);
		if (match) return match;
	}
	return "pt-BR";
}
function getLanguage() {
	if (typeof window === "undefined") return "pt-BR";
	const query = matchLanguage(new URLSearchParams(location.search).get("lang"));
	let stored: string | null = null;
	try {
		if (query) localStorage.setItem(storage, query);
		stored = localStorage.getItem(storage);
	} catch {}
	return chooseLanguage([
		query,
		stored,
		...(navigator.languages ?? [navigator.language]),
	]);
}
export const locale: Locale = getLanguage();
export const docsUrl = languages[locale].docs;
export function setLanguage(next: Locale) {
	if (next === locale || !Object.hasOwn(languages, next)) return;
	const target = new URL(location.href);
	try {
		localStorage.setItem(storage, next);
		if (target.searchParams.has("lang")) target.searchParams.delete("lang");
	} catch {
		target.searchParams.set("lang", next);
	}
	// Navigating to the same URL with a fragment only scrolls to the anchor.
	// Keep fragments (including private codes) and re-initialize translations.
	if (target.href !== location.href)
		history.replaceState(history.state, "", target);
	location.reload();
}
export function translate(
	language: Locale,
	source: string,
	values: Record<string, unknown> = {},
) {
	const dictionary = languages[language].messages;
	const pattern = Object.hasOwn(dictionary, source)
		? dictionary[source]
		: source;
	return pattern.replace(/\{(\w+)\}/g, (placeholder, key) =>
		Object.hasOwn(values, key) ? String(values[key]) : placeholder,
	);
}
export const t = (source: string, values?: Record<string, unknown>) =>
	translate(locale, source, values);
if (typeof document !== "undefined") {
	document.documentElement.lang = locale;
	document.title = "MailBridge • " + t("E-mail para agentes de IA");
	const description = document.querySelector('meta[name="description"]');
	if (description)
		description.setAttribute(
			"content",
			t(
				"Conecte suas caixas ao ChatGPT, Dot ou Codex. Escolha o que cada agente pode ler, organizar e enviar em cada conta.",
			),
		);
}

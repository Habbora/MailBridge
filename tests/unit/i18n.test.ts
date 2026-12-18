import "../../apps/web/panel-locales";
import { expect, test } from "bun:test";
import {
	chooseLanguage,
	translate,
	languages,
	languageList,
} from "../../apps/web/i18n";
test("idioma explícito, regiões, lista do navegador e fallback em pt-BR", () => {
	expect(chooseLanguage([])).toBe("pt-BR");
	expect(chooseLanguage(["xx", "xx-DE"])).toBe("pt-BR");
	expect(chooseLanguage(["fr-FR", "en-GB", "pt-BR"])).toBe("en");
	expect(chooseLanguage(["eS-mX", "en"])).toBe("es-ES");
	expect(chooseLanguage(["pt-PT", "es"])).toBe("pt-BR");
	expect(chooseLanguage(["en", "es-ES"])).toBe("en");
	expect(translate("en", "Texto de reserva")).toBe("Texto de reserva");
	expect(translate("en", "Conectar a {app}", { app: "A {app} & B" })).toBe(
		"Connect to A {app} & B",
	);
	expect(
		translate("es-ES", "Conectar a {app}", { app: "Nome do agente" }),
	).toBe("Conectar a Nome do agente");
});
test("todos os idiomas disponíveis têm as mesmas chaves e parâmetros", () => {
	const keys = Object.keys(languages.en.messages).sort();
	expect(keys.length).toBeGreaterThan(500);
	const placeholders = (value: string) => value.match(/\{\w+\}/g)?.sort() ?? [];
	for (const language of languageList) {
		if (language === "pt-BR") continue;
		const dictionary = languages[language].messages;
		expect(Object.keys(dictionary).sort()).toEqual(keys);
		const invalid = keys.filter(
			(key) =>
				!dictionary[key]?.trim() ||
				JSON.stringify(placeholders(dictionary[key])) !==
					JSON.stringify(placeholders(key)),
		);
		expect(invalid).toEqual([]);
	}
});
test("todo texto literal t() no painel e site tem tradução", async () => {
	const missing = new Set<string>();
	const files = new Bun.Glob("**/*.{ts,tsx}");
	const cwd = import.meta.dir + "/../../apps/web";
	for await (const file of files.scan({ cwd })) {
		if (/node_modules|dist|locales|docs[\\/]/.test(file)) continue;
		const source = await Bun.file(cwd + "/" + file).text();
		for (const item of source.matchAll(/\bt\(\s*("(?:[^"\\]|\\.)*")\s*[,)]/g)) {
			const key = JSON.parse(item[1]);
			if (!Object.hasOwn(languages.en.messages, key)) missing.add(key);
		}
	}
	expect([...missing]).toEqual([]);
});

import { languages } from "./i18n";
import * as identity from "./locales/identity";
import * as shell from "./locales/shell";
import * as mail from "./locales/mail";
import * as messages from "./locales/messages";
for (const dict of [identity, shell, mail, messages]) {
	Object.assign(languages.en.messages, dict.en);
	Object.assign(languages["es-ES"].messages, dict.es);
}

import { languages } from "./i18n";
import * as identity from "./locales/identity";
import * as shell from "./locales/shell";
import * as mail from "./locales/mail";
import * as messages from "./locales/messages";
import * as connections from "./locales/connections";
for (const dict of [identity, shell, mail, messages, connections]) {
	Object.assign(languages.en.messages, dict.en);
	Object.assign(languages["es-ES"].messages, dict.es);
}

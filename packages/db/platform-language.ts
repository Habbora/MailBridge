import type { Language } from "../core/models";
import { categoryLabels, type Category } from "./platform-types";

export function noticeLanguage(input: unknown): Language {
	return input === "en" || input === "es-ES" ? input : "pt-BR";
}

export const noticeCopy = {
	"pt-BR": {
		footer: "E-mail enviado por MailBridge",
		connected: "Sua caixa foi conectada ao MailBridge",
		connection: "Foi registrada uma conexão desta caixa com o MailBridge.",
		review:
			"Se você não reconhece esta atividade, revise o acesso à sua caixa de e-mail.",
		removed: "Sua caixa foi desconectada do MailBridge",
		removal:
			"A conexão desta caixa com o MailBridge foi removida. Os agentes deixaram de ter acesso por essa conexão. Se não reconhece essa atividade, revise sua conta.",
		confirm: "Confirme os avisos do MailBridge",
		verify:
			"Para receber resumos semanais e avisos de desconexão, confirme que este endereço pertence a você. O link vale por 24 horas.",
		ignore: "Se não solicitou a confirmação, ignore esta mensagem.",
		title: "Avisos",
		explanation:
			"Autorize o envio do resumo semanal e dos avisos de desconexão para esta caixa.",
		button: "Confirmar endereço",
		confirmed:
			"Endereço confirmado. Você receberá os resumos e avisos desta caixa.",
		expired:
			"Este link expirou ou já foi usado. Peça outra confirmação no painel.",
		weekly: "Seu resumo semanal do MailBridge",
		report: "Resumo semanal do MailBridge",
		to: " a ",
		time: "horário de Fortaleza",
		inactive: "Nenhuma atividade registrada na semana.",
		note: "Cada lote conta como uma ação. O resumo inclui as propostas e as operações concluídas separadamente.",
		failed: "Falhas em ",
		categories: categoryLabels,
		quota: "% da franquia de ",
		thisMonth: " neste mês — ",
		of: " de ",
		warning: "Você atingiu 80% da sua franquia mensal.",
		paused:
			"O uso desta categoria foi pausado até a renovação ou alteração de plano.",
		remaining:
			"As demais categorias continuam disponíveis enquanto houver saldo.",
	},
	en: {
		footer: "Email sent by MailBridge",
		connected: "Your mailbox was connected to MailBridge",
		connection: "This mailbox was connected to MailBridge.",
		review:
			"If you don't recognise this activity, review who has access to your mailbox.",
		removed: "Your mailbox was disconnected from MailBridge",
		removal:
			"This mailbox was disconnected from MailBridge. Agents can no longer access it through this connection. If you don't recognise this activity, review your account.",
		confirm: "Confirm MailBridge notifications",
		verify:
			"Confirm your email address to receive weekly summaries and disconnection alerts. This link is valid for 24 hours.",
		ignore: "If you didn't request confirmation, ignore this email.",
		title: "Notifications",
		explanation:
			"Allow MailBridge to send weekly summaries and disconnection alerts to this mailbox.",
		button: "Confirm email address",
		confirmed:
			"Email address confirmed. You will receive summaries and alerts for this mailbox.",
		expired:
			"This link has expired or has already been used. Request another confirmation from the dashboard.",
		weekly: "Your weekly MailBridge summary",
		report: "Weekly MailBridge summary",
		to: " to ",
		time: "Fortaleza time",
		inactive: "No activity was recorded this week.",
		note: "Each batch counts as one action. Proposals and completed operations are counted separately.",
		failed: "Failed ",
		categories: {
			consultas: "Queries",
			alteracoes: "Changes",
			envios: "Sends",
		},
		quota: "% of the monthly allowance for ",
		thisMonth: " this month — ",
		of: " of ",
		warning: "You have used 80% of your monthly allowance.",
		paused:
			"This category is paused until your plan renews or you change plans.",
		remaining:
			"Other categories remain available while they have allowance left.",
	},
	"es-ES": {
		footer: "Correo enviado por MailBridge",
		connected: "Tu buzón se ha conectado a MailBridge",
		connection: "Este buzón se ha conectado a MailBridge.",
		review:
			"Si no reconoces esta actividad, revisa quién tiene acceso a tu buzón.",
		removed: "Tu buzón se ha desconectado de MailBridge",
		removal:
			"Este buzón se ha desconectado de MailBridge. Los agentes ya no tienen acceso a través de esta conexión. Si no reconoces esta actividad, revisa tu cuenta.",
		confirm: "Confirma los avisos de MailBridge",
		verify:
			"Confirma tu dirección de correo para recibir resúmenes semanales y avisos de desconexión. El enlace es válido durante 24 horas.",
		ignore: "Si no has solicitado la confirmación, ignora este correo.",
		title: "Avisos",
		explanation:
			"Autoriza el envío de resúmenes semanales y avisos de desconexión a este buzón.",
		button: "Confirmar dirección",
		confirmed:
			"Dirección confirmada. Recibirás los resúmenes y avisos de este buzón.",
		expired:
			"Este enlace ha caducado o ya se ha utilizado. Solicita otra confirmación en el panel.",
		weekly: "Tu resumen semanal de MailBridge",
		report: "Resumen semanal de MailBridge",
		to: " al ",
		time: "hora de Fortaleza",
		inactive: "No se ha registrado actividad esta semana.",
		note: "Cada lote cuenta como una acción. Las propuestas y las operaciones completadas se contabilizan por separado.",
		failed: "Errores en ",
		categories: {
			consultas: "Consultas",
			alteracoes: "Cambios",
			envios: "Envíos",
		},
		quota: " % de la cuota de ",
		thisMonth: " este mes — ",
		of: " de ",
		warning: "Has consumido el 80 % de tu cuota mensual.",
		paused:
			"El uso de esta categoría está en pausa hasta que se renueve o cambies de plan.",
		remaining:
			"Puedes seguir usando las demás categorías mientras quede saldo.",
	},
};

export function quotaNotice(
	language: Language,
	category: Category,
	threshold: 80 | 100,
	used: number,
	limit: number,
) {
	const copy = noticeCopy[language];
	const label = copy.categories[category];
	return {
		language,
		subject: "MailBridge · " + threshold + copy.quota + label.toLowerCase(),
		text: [
			label +
				copy.thisMonth +
				used.toLocaleString(language) +
				copy.of +
				limit.toLocaleString(language) +
				".",
			threshold === 100 ? copy.paused : copy.warning,
			copy.remaining,
		].join("\n"),
	};
}

const activity: Record<string, Record<Language, string>> = {
	status: {
		"pt-BR": "Consultas de status",
		en: "Status checks",
		"es-ES": "Consultas de estado",
	},
	listar: {
		"pt-BR": "Listagens",
		en: "Message listings",
		"es-ES": "Listados de mensajes",
	},
	listar_pastas: {
		"pt-BR": "Consultas de pastas",
		en: "Folder listings",
		"es-ES": "Consultas de carpetas",
	},
	buscar: { "pt-BR": "Pesquisas", en: "Searches", "es-ES": "Búsquedas" },
	ler: { "pt-BR": "Leituras", en: "Message reads", "es-ES": "Lecturas" },
	anexos: {
		"pt-BR": "Listagens de anexos",
		en: "Attachment listings",
		"es-ES": "Listados de archivos adjuntos",
	},
	baixar: {
		"pt-BR": "Downloads de anexos",
		en: "Attachment downloads",
		"es-ES": "Descargas de archivos adjuntos",
	},
	criar_pasta: {
		"pt-BR": "Pastas criadas",
		en: "Folder creations",
		"es-ES": "Creaciones de carpetas",
	},
	mover_mensagens: {
		"pt-BR": "Movimentações",
		en: "Message moves",
		"es-ES": "Traslados de mensajes",
	},
	mover_para_lixeira: {
		"pt-BR": "Movimentos para a lixeira",
		en: "Moves to trash",
		"es-ES": "Traslados a la papelera",
	},
	restaurar: {
		"pt-BR": "Restaurações",
		en: "Restores",
		"es-ES": "Restauraciones",
	},
	salvar_rascunho: {
		"pt-BR": "Rascunhos salvos",
		en: "Draft saves",
		"es-ES": "Borradores guardados",
	},
	editar_rascunho: {
		"pt-BR": "Rascunhos editados",
		en: "Draft edits",
		"es-ES": "Borradores editados",
	},
	propor_envio: {
		"pt-BR": "Propostas de envio",
		en: "Send proposals",
		"es-ES": "Propuestas de envío",
	},
	propor_resposta: {
		"pt-BR": "Propostas de resposta",
		en: "Reply proposals",
		"es-ES": "Propuestas de respuesta",
	},
	recusado: {
		"pt-BR": "Propostas recusadas",
		en: "Rejected proposals",
		"es-ES": "Propuestas rechazadas",
	},
	proposta_criar_pasta: {
		"pt-BR": "Propostas de criação de pasta",
		en: "Folder creation proposals",
		"es-ES": "Propuestas de creación de carpetas",
	},
	proposta_mover_mensagens: {
		"pt-BR": "Propostas de movimentação",
		en: "Message move proposals",
		"es-ES": "Propuestas de traslado",
	},
	proposta_mover_para_lixeira: {
		"pt-BR": "Propostas de envio à lixeira",
		en: "Proposals to move to trash",
		"es-ES": "Propuestas de traslado a la papelera",
	},
	proposta_restaurar: {
		"pt-BR": "Propostas de restauração",
		en: "Restore proposals",
		"es-ES": "Propuestas de restauración",
	},
	proposta_salvar_rascunho: {
		"pt-BR": "Propostas de novo rascunho",
		en: "New draft proposals",
		"es-ES": "Propuestas de borrador",
	},
	proposta_editar_rascunho: {
		"pt-BR": "Propostas de edição de rascunho",
		en: "Draft edit proposals",
		"es-ES": "Propuestas de edición de borrador",
	},
	enviar_email: { "pt-BR": "Envios", en: "Sends", "es-ES": "Envíos" },
	responder_email: {
		"pt-BR": "Respostas",
		en: "Replies",
		"es-ES": "Respuestas",
	},
	SMTP: {
		"pt-BR": "Envios aprovados",
		en: "Approved sends",
		"es-ES": "Envíos aprobados",
	},
};

export function weeklyText(
	start: string,
	end: string,
	events: { action: string; ok: boolean; total: number }[],
	language: Language = "pt-BR",
) {
	const copy = noticeCopy[language];
	const totals = new Map<string, number>();
	for (const e of events) {
		const label = activity[e.action]?.[language] ?? e.action;
		const name = e.ok ? label : copy.failed + label.toLowerCase();
		totals.set(name, (totals.get(name) || 0) + Number(e.total));
	}
	const last = new Date(end + "T00:00:00Z");
	last.setUTCDate(last.getUTCDate() - 1);
	const date = new Intl.DateTimeFormat(language === "en" ? "en-GB" : language, {
		timeZone: "UTC",
		day: "2-digit",
		month: language === "en" ? "short" : "2-digit",
		year: "numeric",
	});
	return [
		copy.report,
		date.format(new Date(start + "T00:00:00Z")) +
			copy.to +
			date.format(last) +
			" · " +
			copy.time,
		"",
		...(totals.size
			? [...totals].map(([k, v]) => k + " — " + v.toLocaleString(language))
			: [copy.inactive]),
		"",
		copy.note,
	].join("\n");
}

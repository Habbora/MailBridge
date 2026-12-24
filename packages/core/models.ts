export interface ConnectionAttempt {
	quando: string;
	email: string;
	host: string;
	acao: "adicionar" | "editar" | "testar" | "monitor" | "oauth" | "cadastro";
	ok: boolean;
	motivo?:
		| "dns"
		| "bloqueado"
		| "tls"
		| "timeout"
		| "conexao"
		| "autenticacao"
		| "inbox"
		| "oauth"
		| "configuracao"
		| "indisponivel";
	duracaoMs: number;
	usuarioPersonalizado: boolean;
	total?: number;
}
export interface Monitor {
	deliveryOk?: boolean;
	total: number;
	uidValidity: string;
	uidNext: number;
	quando: string;
	ok: boolean;
	novos?: boolean;
}
export interface AlertSettings {
	assuntos: string[];
	remetentes: string[];
	desde?: string;
	cursor?: { uidValidity: string; uid: number };
}
export interface MailAlert {
	conta: string;
	uidValidity: string;
	uid: number;
	de: string[];
	assunto: string;
	recebido: string;
}
export type Language = "pt-BR" | "en" | "es-ES";
export interface Mailbox {
	language?: Language;
	ownerId?: string;
	avisos?: AlertSettings;
	trackOpens?: boolean;
	openGeneration?: string;
	deliveryCursor?: { uidValidity: string; uid: number };
	id: string;
	email: string;
	usuario?: string;
	host: string;
	senha?: string;
	smtp?: string;
	porta?: number;
	provider?: "google" | "microsoft";
	refresh_token?: string;
	monitor?: Monitor;
}
export type FolderRoles = { rascunhos?: string; lixeira?: string };
export type BoxPermissions = {
	ler: boolean;
	anexos: boolean;
	organizar: boolean;
	// Missing on existing grants: only pre-authorized paths, with review.
	criarPastas?: "desativada" | "aprovacao" | "automatica";
	apagar: boolean;
	restaurar: boolean;
	lixeiraVirtual: boolean;
	rascunhos: boolean;
	enviar: boolean;
	autoEnviar: boolean;
	autoMover?: boolean;
	autoApagar?: boolean;
};
export interface Agent {
	ownerId?: string;
	autorizadoEm?: string;
	origemAutorizacao?: "oauth" | "token";
	gerenciar?: boolean;
	permissoes?: Record<string, BoxPermissions>;
	id: string;
	nome: string;
	hash: string;
	contas: string[];
	ler: boolean;
	enviar?: boolean;
	anexos?: boolean;
	organizar?: boolean;
	rascunhos?: boolean;
	pastas?: Record<string, string[]>;
	especiais?: Record<string, FolderRoles>;
}
// A legacy agent or mailbox without an owner belongs exclusively to the
// original workspace principal. A stored link alone never delegates ownership.
export function assignedMailbox(
	tenant: string,
	ownerId: string,
	agent: Agent | undefined,
	mailbox: Mailbox | undefined,
) {
	return (
		!!agent &&
		!!mailbox &&
		(agent.ownerId ?? tenant) === ownerId &&
		(mailbox.ownerId ?? tenant) === ownerId &&
		agent.contas.includes(mailbox.id)
	);
}

export function sameMailbox(
	tenant: string,
	ownerId: string,
	agent: Agent,
	expected: Mailbox,
	boxes: Mailbox[],
) {
	return (
		assignedMailbox(tenant, ownerId, agent, expected) &&
		boxes.some(
			(box) =>
				box.id === expected.id &&
				assignedMailbox(tenant, ownerId, agent, box) &&
				box.email === expected.email &&
				(box.usuario || box.email) === (expected.usuario || expected.email) &&
				box.host === expected.host &&
				box.smtp === expected.smtp &&
				box.porta === expected.porta &&
				box.provider === expected.provider,
		)
	);
}
export type AttachmentInfo = {
	id: string;
	filename: string;
	contentType: string;
	size: number;
	expires: number;
	sha256: string;
};
export interface ImapProposal {
	autorizarPasta?: true;
	filesInfo?: AttachmentInfo[];
	ownerId?: string;
	virtual?: string;
	id: string;
	agente: string;
	conta: string;
	operacao: import("./tools").Change;
	especiais?: FolderRoles;
	dados: {
		conta: string;
		pasta: string;
		destino?: string;
		uidValidity?: string;
		uids?: number[];
		uid?: number;
		para?: string;
		assunto?: string;
		texto?: string;
		attachmentIds?: string[];
	};
	previa: import("./organization").OrganizationPreview;
}
export interface Draft {
	filesInfo?: AttachmentInfo[];
	ownerId?: string;
	id: string;
	agente: string;
	conta: string;
	texto: string;
	para: string;
	assunto: string;
	referencia?: string;
	pasta?: string;
}
export interface Audit {
	quando: string;
	agente: string;
	acao: string;
	conta?: string;
	ok: boolean;
}
export type SentCopy = "saved" | "existing" | "unconfirmed";
export type DeliverySignal = {
	type: "delivered" | "delayed" | "failed" | "replied" | "displayed";
	at: string;
	messageId?: string;
	envelopeId?: string;
	address: string;
};
export type DeliveryEvent = {
	type: DeliverySignal["type"] | "opened";
	at: string;
};
export type DeliveryHeaders = {
	messageId: string;
	envelopeId: string;
	trackOpens: boolean;
	pixelToken?: string;
};
export interface SendHistory {
	id?: string;
	smtpRejected?: boolean;
	trackOpens?: boolean;
	events?: DeliveryEvent[];
	sentCopyAt?: string;
	quando: string;
	agente: string;
	conta: string;
	para?: string;
	assunto?: string;
	aprovado: boolean;
	resposta?: boolean;
	ok: boolean;
	sentCopy?: SentCopy;
}
export type AuditEvent = Audit & {
	ownerId: string;
	origem?: "agente" | "painel";
	envio?: Pick<Draft, "para" | "assunto"> & {
		resposta: boolean;
		smtpRejected?: boolean;
		sentCopy?: SentCopy;
		id?: string;
		pasta?: string;
		messageId?: string;
		envelopeId?: string;
		openGeneration?: string;
		pixelDigest?: string;
		events?: DeliveryEvent[];
		sentCopyAt?: string;
	};
} & (
		| { agentId: string; mailboxId?: never; conta?: never }
		| { agentId?: string; mailboxId: string; conta: string }
	);
export type ProviderTemplate = {
	ownerId?: string;
	id: string;
	nome: string;
	host: string;
	smtp: string;
	porta: number;
};
export type State = {
	modelos?: ProviderTemplate[];
	envios?: SendHistory[];
	contas: Mailbox[];
	agentes: Agent[];
	fila: (Draft | ImapProposal)[];
	historico: Audit[];
};
export interface Usage {
	acertos: number;
	agrupadas: number;
	bloqueios: number;
	consultas: number;
	entradas: number;
	bytes: number;
	ativas: number;
	limites: {
		agente: number;
		conta: number;
		proposta: number;
		simultaneas: number;
		ttl: number;
	};
}
export type AgentActivity = {
	primeiroUsoEm?: string;
	ultimoUsoEm?: string;
};
export interface DashboardState {
	trackingPixel?: boolean;
	conexoes?: ConnectionAttempt[];
	envios?: SendHistory[];
	modelos: ProviderTemplate[];
	name: string;
	counts: {
		accounts: number;
		agents: number;
		approvals: number;
		failures: number;
	};
	uso?: Usage;
	oauth: string[];
	contas: (Omit<Mailbox, "senha" | "refresh_token"> & {
		smtpEnabled?: boolean;
	})[];
	agentes: (Omit<Agent, "hash"> & AgentActivity)[];
	fila: (Draft | ImapProposal)[];
	historico: Audit[];
}

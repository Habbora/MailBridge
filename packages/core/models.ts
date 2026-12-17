export interface Monitor {
	total: number;
	uidValidity: string;
	uidNext: number;
	quando: string;
	ok: boolean;
	novos?: boolean;
}
export interface Mailbox {
	id: string;
	email: string;
	host: string;
	senha?: string;
	smtp?: string;
	porta?: number;
	provider?: "google" | "microsoft";
	refresh_token?: string;
	monitor?: Monitor;
}
export interface Agent {
	id: string;
	nome: string;
	hash: string;
	contas: string[];
	ler: boolean;
	enviar?: boolean;
	anexos?: boolean;
}
export interface Draft {
	id: string;
	agente: string;
	conta: string;
	texto: string;
	para: string;
	assunto: string;
	referencia?: string;
}
export interface Audit {
	quando: string;
	agente: string;
	acao: string;
	conta?: string;
	ok: boolean;
}
export type ProviderTemplate = {
	id: string;
	nome: string;
	host: string;
	smtp: string;
	porta: number;
};
export type State = {
	modelos?: ProviderTemplate[];
	contas: Mailbox[];
	agentes: Agent[];
	fila: Draft[];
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
export interface DashboardState {
	modelos: ProviderTemplate[];
	name: string;
	uso: Usage;
	oauth: string[];
	contas: Omit<Mailbox, "senha" | "refresh_token">[];
	agentes: Omit<Agent, "hash">[];
	fila: Draft[];
	historico: Audit[];
}

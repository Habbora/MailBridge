import { z } from "zod";
const id = z.uuid();
export const conta = z.object({
	email: z.email(),
	host: z.hostname().refine((h) => h.includes(".")),
	smtp: z.union([z.hostname(), z.literal("")]).optional(),
	porta: z.coerce
		.number()
		.refine((n) => [465, 587].includes(n))
		.default(587),
	senha: z.string().min(1).max(2048),
});
export const agente = z.object({
	nome: z.string().trim().min(1).max(80),
	contas: z.array(id).min(1),
	ler: z.boolean(),
	anexos: z.boolean().default(false),
	enviar: z.boolean().default(false),
});

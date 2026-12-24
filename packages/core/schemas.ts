import { z } from "zod";
import { folderName } from "./tools";
const id = z.uuid();
const rolePath = folderName.refine((path) => path.toUpperCase() !== "INBOX");
const folderRoles = z
	.object({
		rascunhos: rolePath.optional(),
		lixeira: rolePath.optional(),
	})
	.strict()
	.refine(({ rascunhos, lixeira }) => rascunhos !== lixeira);
export const conta = z.object({
	email: z.email().max(254),
	usuario: z
		.string()
		.max(254)
		.regex(/^[^\p{Cc}\u202a-\u202e\u2066-\u2069]*$/u)
		.trim()
		.optional(),
	host: z.hostname().refine((h) => h.includes(".")),
	smtp: z.union([z.hostname(), z.literal("")]).optional(),
	porta: z.coerce
		.number()
		.refine((n) => [465, 587].includes(n))
		.default(587),
	senha: z.string().min(1).max(2048),
});
export const boxPermissions = z
	.object({
		ler: z.boolean(),
		anexos: z.boolean(),
		organizar: z.boolean(),
		criarPastas: z.enum(["desativada", "aprovacao", "automatica"]).optional(),
		apagar: z.boolean(),
		restaurar: z.boolean(),
		lixeiraVirtual: z.boolean(),
		rascunhos: z.boolean(),
		enviar: z.boolean(),
		autoEnviar: z.boolean(),
		autoMover: z.boolean().optional(),
		autoApagar: z.boolean().optional(),
	})
	.strict()
	.refine((p) => !p.criarPastas || p.organizar)
	.refine((p) => !p.autoMover || p.organizar)
	.refine((p) => !p.autoApagar || p.apagar)
	.refine((p) => !p.autoEnviar || p.enviar);
export const agente = z
	.object({
		nome: z.string().trim().min(1).max(80),
		contas: z
			.array(id)
			.max(100)
			.refine((a) => new Set(a).size === a.length),
		gerenciar: z.boolean().optional(),
		permissoes: z.record(id, boxPermissions).optional(),
		ler: z.boolean().default(false),
		anexos: z.boolean().default(false),
		enviar: z.boolean().default(false),
		organizar: z.boolean().default(false),
		rascunhos: z.boolean().default(false),
		pastas: z.record(id, z.array(folderName).min(1).max(100)).optional(),
		especiais: z.record(id, folderRoles).optional(),
	})
	.refine((a) => a.gerenciar || a.contas.length > 0)
	.refine(
		(a) =>
			!a.permissoes ||
			(a.contas.every((c) => !!a.permissoes![c]) &&
				Object.keys(a.permissoes).length === a.contas.length),
	)
	.refine((a) =>
		Object.values(a.pastas ?? {}).every((paths) =>
			paths.every((p) => !/MBVault-/i.test(p)),
		),
	)
	.refine((a) => Object.keys(a.pastas ?? {}).every((c) => a.contas.includes(c)))
	.refine((a) =>
		Object.entries(a.especiais ?? {}).every(
			([id, roles]) =>
				a.contas.includes(id) &&
				Object.values(roles).every(
					(path) => !!path && a.pastas?.[id]?.includes(path),
				),
		),
	);

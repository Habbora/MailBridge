import type { TenantContext, Sender } from "./context";
import type { mailboxes } from "./mailboxes";
export function decisions(
	{ repo, tenant, uso }: TenantContext,
	credencial: ReturnType<typeof mailboxes>["credencial"],
	send: Sender,
) {
	return async function decide(i: string, aprovar: boolean) {
		const preview = (await repo.read(tenant)).fila.find((d) => d.id === i);
		if (!preview) throw Error();
		if (aprovar) await uso.consumir("smtp", preview.conta, 10);
		const { draft, c, a } = await repo.change(tenant, (s) => {
			const draft = s.fila.find((d) => d.id === i);
			if (!draft) throw Error();
			const c = s.contas.find((c) => c.id === draft.conta);
			if (!c) throw Error();
			const a = s.agentes.find(
				(a) => a.id === draft.agente && a.enviar && a.contas.includes(c.id),
			);
			if (!a || !c?.smtp) throw Error();
			s.fila = s.fila.filter((d) => d.id !== i);
			return { draft, c, a };
		});
		const log = (ok: boolean) =>
			repo.log(tenant, {
				quando: new Date().toISOString(),
				agente: a.nome,
				acao: aprovar ? "SMTP" : "recusado",
				conta: c.email,
				ok,
			});
		if (aprovar)
			try {
				const cred = await credencial(c);
				if (
					!(await repo.read(tenant)).agentes.some(
						(x) => x.id === a.id && x.contas.includes(c.id),
					)
				)
					throw Error();
				await send(cred, draft);
			} catch {
				await log(false);
				return false;
			}
		await log(true);
		return true;
	};
}

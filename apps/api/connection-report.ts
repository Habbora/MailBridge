import type { ConnectionAttempt } from "../../packages/core/models";
import type { AccountInput, TenantContext } from "./context";

type Reason = NonNullable<ConnectionAttempt["motivo"]>;
export class ConnectionFailure extends Error {
	constructor(readonly motivo: Reason) {
		super("Não foi possível verificar a conexão IMAP.");
	}
}

// Never include a server's message, command, response or OAuth payload in the report.
export function classifyConnectionError(error: unknown, oauth = false): Reason {
	if (error instanceof ConnectionFailure) return error.motivo;
	if (!error || typeof error !== "object") return "indisponivel";
	const { code, authenticationFailed, tlsFailed, serverResponseCode } =
		error as Record<string, unknown>;
	if (code === "MAIL_DESTINATION_DENIED") return "bloqueado";
	if (code === "MAIL_INBOX_UNAVAILABLE") return "inbox";
	if (typeof code === "string") {
		if (["ENOTFOUND", "EAI_AGAIN", "ENODATA", "EAI_NONAME"].includes(code))
			return "dns";
		if (
			[
				"ETIMEDOUT",
				"ETIMEOUT",
				"CONNECT_TIMEOUT",
				"GREETING_TIMEOUT",
				"UPGRADE_TIMEOUT",
				"LockTimeout",
			].includes(code)
		)
			return "timeout";
		if (
			/^(ERR_TLS_|ERR_SSL_|CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|STARTTLS_INJECTION)/.test(
				code,
			)
		)
			return "tls";
		if (
			[
				"ECONNREFUSED",
				"ECONNRESET",
				"EHOSTUNREACH",
				"ENETUNREACH",
				"EPIPE",
				"NoConnection",
				"EConnectionClosed",
				"ClosedAfterConnectTLS",
				"ClosedAfterConnectText",
			].includes(code)
		)
			return "conexao";
	}
	if (tlsFailed === true) return "tls";
	if (
		authenticationFailed === true ||
		serverResponseCode === "AUTHENTICATIONFAILED"
	)
		return oauth ? "oauth" : "autenticacao";
	return "indisponivel";
}

export async function reportConnection(
	{ repo, tenant }: Pick<TenantContext, "repo" | "tenant">,
	c: AccountInput,
	acao: ConnectionAttempt["acao"],
	check: () => Promise<unknown>,
) {
	const start = performance.now();
	const entry: ConnectionAttempt = {
		acao,
		quando: new Date().toISOString(),
		email: c.email,
		host: c.host,
		usuarioPersonalizado: !!c.usuario && c.usuario !== c.email,
		ok: false,
		duracaoMs: 0,
	};
	try {
		const result = await check();
		entry.ok = true;
		const total = (result as { total?: unknown } | null)?.total;
		if (typeof total === "number" && Number.isSafeInteger(total) && total >= 0)
			entry.total = total;
		return result;
	} catch (error) {
		entry.motivo = classifyConnectionError(error, !!c.provider);
		throw new ConnectionFailure(entry.motivo);
	} finally {
		// Repeated background checks should not evict manual tests.
		if (acao !== "monitor" || c.monitor?.ok !== entry.ok) {
			entry.duracaoMs = Math.round(performance.now() - start);
			await repo
				.recordConnection(tenant, c.ownerId ?? tenant, entry)
				.catch(() => {
					// Never retry a user operation or print database details on a logging failure.
					console.warn(
						"Não foi possível registrar a tentativa de conexão IMAP.",
					);
				});
		}
	}
}

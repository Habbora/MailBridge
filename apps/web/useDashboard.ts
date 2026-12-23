import { t, locale } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ConnectionError } from "./lib/api";
import { connectionMessage } from "./connection-report";
import { useForm } from "react-hook-form";
import type {
	DashboardState,
	FolderRoles,
	BoxPermissions,
} from "../../packages/core/models";
export function useDashboard(screen: string) {
	const client = useQueryClient();
	const [key, setKey] = useState(""),
		[message, notify] = useState(""),
		[busy, setBusy] = useState(false);
	const submitting = useRef(false);
	const {
		data: d,
		refetch,
		isFetching,
		error,
	} = useQuery<DashboardState>({
		queryKey: ["estado", screen],
		queryFn: async () => ({
			modelos: [],
			oauth: [],
			contas: [],
			agentes: [],
			fila: [],
			historico: [],
			...(await api("estado", { screen })),
		}),
		gcTime: 0,
		refetchInterval: 60000,
	});
	const oauth = useForm<{ email: string; provider: string }>();
	const agent = useForm<{
		nome: string;
		gerenciar: boolean;
		permissoes: Record<string, BoxPermissions>;
		pastas: Record<string, string[]>;
		especiais: Record<string, FolderRoles>;
		contas: string[];
	}>({
		defaultValues: {
			contas: [],
			gerenciar: false,
			permissoes: {},
			pastas: {},
			especiais: {},
		},
	});
	const resetAgent = agent.reset;
	const resetOAuth = oauth.reset;
	useEffect(() => {
		resetAgent();
		if (screen !== "accounts") resetOAuth();
		setKey("");
	}, [screen, resetAgent, resetOAuth]);
	// Do not put IMAP passwords, OAuth tickets or one-time agent tokens in
	// React Query's mutation history, even while the dashboard stays mounted.
	async function run(
		path: string,
		data: unknown,
		done?: () => void,
		onError: (message: string) => void = notify,
	) {
		if (submitting.current) return;
		submitting.current = true;
		setBusy(true);
		notify("");
		try {
			const r = await api(path, data);
			done?.();
			if (path === "oauth/consent") {
				location.replace(r.redirect);
				return;
			}
			if (path === "agente") {
				setKey(r.chave);
				agent.reset();
			}

			if (path === "decidir" && r.sentCopy) {
				notify(
					r.sentCopy === "unconfirmed"
						? t(
								"O servidor SMTP aceitou o e-mail. Não foi possível confirmar a cópia em Enviados. Confira o webmail sem reenviar a mensagem.",
							)
						: t("O servidor SMTP aceitou o e-mail. A cópia está em Enviados."),
				);
				return;
			}

			if (r.resultado) {
				const { estado, uid, novosUids } = r.resultado;
				notify(
					[
						estado && t(estado),
						uid && t("Novo UID {uid}", { uid }),
						novosUids?.length &&
							t("UIDs de origem e destino") +
								" " +
								novosUids.map((x) => x.uid + " → " + x.novoUid).join(", "),
					]
						.filter(Boolean)
						.join(" · "),
				);
				return;
			}
			notify(
				r.total !== undefined
					? [
							t("Conexão confirmada • {count} mensagens na INBOX.", {
								count: Number(r.total).toLocaleString(locale),
							}),
							r.mensagemAviso && t(r.mensagemAviso),
						]
							.filter(Boolean)
							.join(" ")
					: t("Operação concluída."),
			);
		} catch (e) {
			if (e instanceof ConnectionError) onError(connectionMessage(e.motivo));
			else if (e instanceof Error) onError(e.message);
		} finally {
			submitting.current = false;
			setBusy(false);
			void client.invalidateQueries({ queryKey: ["estado"] });
		}
	}
	const remove = (id: string, question: string) => {
		if (confirm(question)) run("remover", { id });
	};
	return {
		d,
		refetch,
		isFetching,
		error,
		key,
		setKey,
		message,
		notify,

		oauth,
		agent,
		busy,
		run,
		remove,
	};
}
export type Controls = ReturnType<typeof useDashboard>;

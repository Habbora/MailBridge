import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "./lib/api";
import { useForm } from "react-hook-form";
import type { DashboardState } from "../../packages/core/models";
export function useDashboard() {
	const [key, setKey] = useState(""),
		[message, notify] = useState("");
	const {
		data: d,
		refetch,
		isFetching,
		error,
	} = useQuery<DashboardState>({
		queryKey: ["estado"],
		queryFn: () => api("estado"),
		refetchInterval: 60000,
	});
	const oauth = useForm<{ email: string; provider: string }>();
	const agent = useForm<{
		nome: string;
		ler: boolean;
		anexos: boolean;
		enviar: boolean;
		contas: string[];
	}>({
		defaultValues: { contas: [], ler: false, anexos: false, enviar: false },
	});
	const action = useMutation({
		mutationFn: async ({ path, data }: { path: string; data: unknown }) =>
			api(path, data),
		onSuccess: (r, v) => {
			if (v.path === "oauth/consent") {
				location.replace(r.redirect);
				return;
			}
			if (v.path === "agente") {
				setKey(r.chave);
				agent.reset();
			}

			notify(
				r.total !== undefined
					? "Conexão confirmada • " + r.total + " mensagens na INBOX"
					: "Operação concluída.",
			);
		},
		onError: (e) => notify(e.message),
		onSettled: () => {
			void refetch();
		},
	});
	const run = (path: string, data: unknown, done?: () => void) => {
		notify("");
		action.mutate({ path, data }, { onSuccess: done });
	};
	const busy = action.isPending;
	const remove = (item: { id: string; email?: string }) => {
		if (
			confirm(
				item.email
					? "Desconectar a conta e remover seus avisos, filtros e autorizações?"
					: "Revogar o token do agente?",
			)
		)
			run("remover", { id: item.id });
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

import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { api } from "./lib/api";
import { useForm } from "react-hook-form";
import type { DashboardState } from "../../packages/core/models";
export const hosts = {
	Umbler: "imap.umbler.com",
	UOL: "imap.uol.com.br",
	Gmail: "imap.gmail.com",
	Outro: "",
};
export function useDashboard(token: string) {
	const [key, setKey] = useState(""),
		[message, notify] = useState("");
	const {
		data: d,
		refetch,
		isFetching,
		error,
	} = useQuery<DashboardState>({
		queryKey: ["estado"],
		queryFn: () => api(token, "estado"),
		refetchInterval: 60000,
	});
	const mail = useForm({
		defaultValues: {
			host: hosts.Umbler,
			email: "",
			senha: "",
			smtp: "",
			porta: "587",
			provedor: "Umbler",
		},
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
			api(token, path, data),
		onSuccess: (r, v) => {
			if (v.path === "agente") {
				setKey(r.chave);
				agent.reset();
			}
			if (v.path === "conta") mail.reset();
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
	const run = (path: string, data: unknown) => {
		notify("");
		action.mutate({ path, data });
	};
	const busy = action.isPending;
	const remove = (item: { id: string; email?: string }) => {
		if (
			confirm(
				item.email
					? "Desconectar a conta e remover as autorizações associadas?"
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
		mail,
		oauth,
		agent,
		busy,
		run,
		remove,
	};
}
export type Controls = ReturnType<typeof useDashboard>;

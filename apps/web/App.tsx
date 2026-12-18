import { Language } from "./Language";
import { t } from "./i18n";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "./lib/api";
import { AuthLogin, restoreAuthTarget } from "./AuthLogin";
import type { Identity } from "./Users";

restoreAuthTarget();
const params = new URLSearchParams(location.search);
const verifying = params.has("confirmar") || params.has("redefinir");
function openPanel() {
	const next = params.get("next") ?? "";
	const screen =
		params.has("mcp") || params.has("conectar")
			? "agents"
			: /^[a-z]{1,32}$/.test(next)
				? next
				: "accounts";
	// Only internal single-segment routes. The server verifies access on navigation.
	const target = new URL("/app/" + screen, location.origin);
	for (const key of ["lang", "mcp", "conectar"]) {
		const value = params.get(key);
		if (value) target.searchParams.set(key, value);
	}
	if (screen === "conectar") target.hash = location.hash;
	location.replace(target.href);
}
export function App() {
	const restored = useQuery<Identity | null>({
		queryKey: ["sessao"],
		queryFn: () => api("sessao"),
		staleTime: Infinity,
		retry: 1,
		enabled: !verifying,
	});
	useEffect(() => {
		if (restored.data && !verifying) openPanel();
	}, [restored.data]);
	if (!verifying && (restored.isPending || restored.data))
		return <main className="p-8">{t("Verificando sessão…")}</main>;
	return (
		<>
			<div className="flex justify-end bg-slate-100 px-4 pt-3">
				<Language />
			</div>
			<AuthLogin onSuccess={openPanel} />
		</>
	);
}

import { useState } from "react";
import { useMutation, useQueryClient, useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "./lib/api";
import { logo } from "./Logo";
import { Dashboard } from "./Dashboard";
import { Button } from "./components/ui/button";
import type { Identity } from "./Users";
export function App() {
	const client = useQueryClient();
	const [identity, setIdentity] = useState<Identity>();
	const [legacy, setLegacy] = useState(false);
	const restored = useQuery({
		queryKey: ["sessao"],
		queryFn: () => api("sessao"),
		staleTime: Infinity,
		retry: 1,
	});
	const auth = useMutation({
		mutationFn: async (form: FormData) => {
			const identity: Identity = legacy
				? await api("token", {}, String(form.get("token")).trim())
				: await api("login", Object.fromEntries(form));
			client.setQueryData(["estado"], await api("estado"));
			return identity;
		},
		onSuccess: setIdentity,
	});
	if (restored.isPending)
		return <main className="p-8">Verificando sessão…</main>;
	const current = identity ?? restored.data;
	if (current) return <Dashboard identity={current} />;
	return (
		<main className="min-h-screen grid place-items-center p-5 bg-slate-100">
			<form
				className="card max-w-md w-full p-8 gap-6"
				onSubmit={(e) => {
					e.preventDefault();
					auth.mutate(new FormData(e.currentTarget));
				}}
			>
				{logo}
				<div>
					<h1>Central de e-mails</h1>
					<p className="mt-2 text-slate-500">
						{legacy
							? "Use o token administrativo do espaço."
							: "Entre com sua conta do MailBridge."}
					</p>
				</div>
				{legacy ? (
					<label key="token">
						Token administrativo
						<input type="password" name="token" required autoComplete="off" />
					</label>
				) : (
					<>
						<label>
							E-mail ou usuário
							<input
								type="text"
								name="email"
								required
								autoComplete="username"
							/>
						</label>
						<label>
							Senha
							<input
								name="password"
								type="password"
								required
								autoComplete="current-password"
							/>
						</label>
					</>
				)}
				{auth.error && <p role="alert">{auth.error.message}</p>}
				<Button disabled={auth.isPending}>
					Entrar <ArrowRight />
				</Button>
				<Button
					type="button"
					variant="ghost"
					onClick={() => {
						auth.reset();
						setLegacy(!legacy);
					}}
					disabled={auth.isPending}
				>
					{legacy ? "Usar e-mail e senha" : "Usar token administrativo"}
				</Button>
				{!legacy && (
					<small>
						Esqueceu a senha? Solicite uma redefinição ao administrador do
						espaço.
					</small>
				)}
				<a className="text-center text-teal-800 hover:underline" href="/docs">
					Documentação e integrações
				</a>
			</form>
		</main>
	);
}

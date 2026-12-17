import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "./lib/api";
import { logo } from "./Logo";
import { Dashboard } from "./Dashboard";
import { Button } from "./components/ui/button";
import { useForm } from "react-hook-form";
export function App() {
	const client = useQueryClient();
	const [token, setToken] = useState("");
	const login = useForm<{ token: string }>();
	const auth = useMutation({
		mutationFn: async ({ token }: { token: string }) => {
			const key = token.trim();
			client.setQueryData(["estado"], await api(key, "estado"));
			login.reset();
			setToken(key);
		},
	});
	if (token) return <Dashboard token={token} />;
	return (
		<main className="min-h-screen grid place-items-center p-5 bg-slate-100">
			<form
				className="card max-w-md w-full p-8 gap-6"
				onSubmit={login.handleSubmit((v) => auth.mutate(v))}
			>
				{logo}
				<div>
					<h1>Central de e-mails</h1>
					<p className="mt-2 text-slate-500">
						Use o token do seu espaço para gerenciar caixas e agentes.
					</p>
				</div>
				<label>
					Token administrativo
					<input
						type="password"
						required
						autoComplete="current-password"
						{...login.register("token")}
					/>
				</label>
				{auth.error && <p role="alert">{auth.error.message}</p>}
				<Button disabled={auth.isPending}>
					Entrar <ArrowRight />
				</Button>
			</form>
		</main>
	);
}

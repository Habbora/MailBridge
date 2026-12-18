import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./style.css";
export function mount(children: ReactNode) {
	const client = new QueryClient({
		defaultOptions: {
			queries: { retry: false, refetchOnWindowFocus: false },
			mutations: { gcTime: 0 },
		},
	});
	createRoot(document.getElementById("root")!).render(
		<QueryClientProvider client={client}>{children}</QueryClientProvider>,
	);
}

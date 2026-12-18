import type { Category } from "../../packages/db/platform-types";

// New provider integrations implement these server-only boundaries. No checkout,
// webhook or WhatsApp endpoint is enabled until credentials and a provider exist.
export type BillingChange = {
	eventId: string;
	subscriptionId: string;
	userId: string;
	planId: string;
	state: "active" | "past_due" | "cancelled";
	occurredAt: Date;
};

export interface PaymentProvider {
	createCheckout(input: {
		userId: string;
		planId: string;
		returnUrl: URL;
	}): Promise<URL>;
	cancel(subscriptionId: string): Promise<void>;
	// Verify the signature against the unmodified request body before parsing it.
	verifiedEvent(request: Request): Promise<BillingChange>;
}

export type MobileNotice =
	| { type: "limit"; category: Category; percent: 80 | 100 }
	| { type: "approval"; proposalId: string; panelUrl: URL };
export interface WhatsAppProvider {
	notify(
		verifiedNumber: string,
		idempotencyKey: string,
		notice: MobileNotice,
	): Promise<void>;
	verifiedDecision(request: Request): Promise<{
		eventId: string;
		number: string;
		proposalId: string;
		approve: boolean;
	}>;
}

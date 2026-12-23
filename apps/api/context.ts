import type { Repository } from "../../packages/db";
import type { controle } from "../../packages/core/control";
import type {
	DeliveryHeaders,
	Draft,
	Mailbox,
	SentCopy,
} from "../../packages/core/models";
export interface TenantContext {
	tenant: string;
	repo: Repository;
	uso: ReturnType<typeof controle>;
}
export type AccountInput = Omit<Mailbox, "id"> & {
	id?: string;
	access_token?: string;
};
export type MailBackend = (
	account: AccountInput,
	op: string,
	args: unknown[],
) => Promise<unknown>;
export type Sender = (
	account: AccountInput,
	draft: Draft & {
		attachments?: { filename: string; contentType: string; content: Buffer }[];
		delivery?: DeliveryHeaders;
	},
	saveSent?: boolean,
	onAccepted?: (at: string) => Promise<void>,
) => Promise<SentCopy | void>;

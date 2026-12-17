import type { Mailbox } from "./models";
export const resumo = ({ id, email, host }: Mailbox) => ({ id, email, host });

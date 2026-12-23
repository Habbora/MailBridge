import type { DeliveryEvent, SendHistory, SentCopy } from "./models";

type Submission = "accepted" | "unconfirmed" | "rejected";
type Delivery = "delivered" | "delayed" | "failed";
export type DeliveryTimelineEvent = {
	type: Submission | `sent_copy_${SentCopy}` | DeliveryEvent["type"];
	at: string;
};

// Opening and reply signals are independent of the last delivery report.
export function deliveryStatus(send: SendHistory) {
	if (send.smtpRejected)
		return {
			smtp: "rejected",
			status: "failed",
			openSignal: false,
			replied: false,
		} as const;
	const smtp: Submission = send.ok ? "accepted" : "unconfirmed";
	let status: Submission | Delivery = smtp;
	let latest = -Infinity;
	let openSignal = false;
	let replied = false;
	for (const { type, at } of send.events ?? []) {
		const time = Date.parse(at);
		if (!Number.isFinite(time)) continue;
		if (type === "opened" || type === "displayed") openSignal = true;
		if (type === "replied") replied = true;
		if (type === "delayed" && latest === -Infinity) status = "delayed";
		if ((type === "delivered" || type === "failed") && time >= latest) {
			latest = time;
			status = type;
		}
	}
	return { smtp, status, openSignal, replied };
}

export function deliveryTimeline(send: SendHistory): DeliveryTimelineEvent[] {
	const timeline: DeliveryTimelineEvent[] = [
		{ type: deliveryStatus(send).smtp, at: send.quando },
	];
	if (send.sentCopy && send.sentCopyAt)
		timeline.push({ type: `sent_copy_${send.sentCopy}`, at: send.sentCopyAt });
	for (const { type, at } of send.events ?? [])
		if (Number.isFinite(Date.parse(at))) timeline.push({ type, at });
	return timeline.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

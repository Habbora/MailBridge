import { expect, test } from "bun:test";
import { acceptsOrigin } from "../../packages/core/origin";
test("Traefik encaminha HTTP interno e preserva origem HTTPS", () => {
	const expected = "https://mail.example.com";
	const req = new URL("http://mail.example.com/estado");
	expect(acceptsOrigin(req, expected, expected)).toBe(true);
	expect(acceptsOrigin(req, null, expected)).toBe(true);
	expect(acceptsOrigin(req, "https://evil.example.com", expected)).toBe(false);
	expect(acceptsOrigin(new URL("http://localhost/"), null, expected)).toBe(
		false,
	);
});

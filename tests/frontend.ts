import { fixture } from "./fixture";
const s = await fixture();
console.log(JSON.stringify({ url: s.url.href, admin: s.admin }));

import { mount } from "./mount";
import { Landing } from "./Landing";

const params = new URLSearchParams(location.search);
if (["mcp", "confirmar", "redefinir"].some((key) => params.has(key))) {
	location.replace("/app" + location.search + location.hash);
} else mount(<Landing />);

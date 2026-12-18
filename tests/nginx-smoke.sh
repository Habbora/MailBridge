#!/bin/sh
# Run only against the API and web images in an isolated Docker network.
set -eu
api_image=${1:?API image is required}
web_image=${2:?Frontend image is required}
net=mb-web-test-$(openssl rand -hex 6)
docker network create --internal "$net" >/dev/null
cleanup() {
  for id in ${web:-} ${api:-} ${cache:-} ${pg:-}; do
    docker stop -t 2 "$id" >/dev/null || true
  done
  docker network rm "$net" >/dev/null || true
}
trap cleanup EXIT
pg=$(docker run -d --rm --network "$net" --network-alias testpg --tmpfs /var/lib/postgresql/data -e POSTGRES_PASSWORD=isolated-test postgres:17-alpine)
cache=$(docker run -d --rm --network "$net" --network-alias testcache redis:7-alpine)
for i in $(seq 1 25); do if docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres -q; then break; fi; sleep 1; done
api=$(docker run -d --rm --network "$net" --network-alias testapi \
  -e NODE_ENV=production -e PUBLIC_ORIGIN=https://mailbridge.test \
  -e BETTER_AUTH_SECRET="$(openssl rand -hex 32)" -e MAILBRIDGE_ADMIN_EMAIL=admin -e MAILBRIDGE_ADMIN_PASSWORD="$(openssl rand -hex 20)" \
  -e DATABASE_URL=postgres://postgres:isolated-test@testpg:5432/postgres -e REDIS_URL=redis://testcache:6379 "$api_image")
for i in $(seq 1 25); do if docker exec "$api" bun -e 'process.exit((await fetch("http://localhost:3000/healthz")).ok?0:1)' 2>/dev/null; then break; fi; sleep 1; done
web=$(docker run -d --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt=no-new-privileges --network "$net" --network-alias testweb -e PUBLIC_ORIGIN=https://mailbridge.test -e API_URL=http://testapi:3000 "$web_image")
sleep 1
docker exec "$web" wget -q -O - http://127.0.0.1:3000/healthz | grep -q ok
docker exec "$web" nginx -t -c /tmp/mailbridge.conf
docker exec -i "$api" bun - <<'JS'
const host="mailbridge.test";
const api=async(path,data,cookie="")=>{
 const r=await fetch("http://localhost:3000/api/"+path,{method:"POST",headers:{host,cookie,"x-mailbridge":"panel","content-type":"application/json"},body:JSON.stringify(data)});
 if(!r.ok)throw Error("API "+path+" "+r.status);
 if(path==="login"){
  const c=r.headers.getSetCookie().find(c=>c.startsWith("__Host-mailbridge="));
  if(!c||!c.includes("HttpOnly")||!c.includes("Secure")||!c.includes("Path=/;"))throw Error("Invalid cookie");
  return c.split(";")[0];
 }
};
const check=async(path,status,cookie="",method="GET")=>{
 const r=await fetch("http://testweb:3000"+path,{method,headers:{host,cookie},redirect:"manual"});
 if(r.status!==status)throw Error(path+" expected "+status+" got "+r.status);
 if(/^\/(app|admin|private|super)/.test(path)&&!r.headers.get("cache-control")?.includes("no-store"))throw Error("cache "+path);
 if(!r.headers.get("content-security-policy")?.includes("frame-ancestors")||r.headers.get("referrer-policy")!=="no-referrer")throw Error("missing security headers");
 return r;
};
for(const path of ["/","/app","/docs","/docs/es/mcp","/.well-known/oauth-authorization-server","/.well-known/oauth-protected-resource/mcp"])await check(path,200);
for(const path of ["/_check/session","/internal/frontend/session","/panel.html","/login.html","/app/unknown"])await check(path,404);
const redirect=await check("/app/conectar?lang=en",302);
if(redirect.headers.get("location")!=="/app?next=conectar&lang=en")throw Error("login redirect");
await check("/oauth/callback",400);
const clean=await fetch("http://localhost:3000/api/oauth/mailbox-return",{headers:{host}});
if (!clean.ok||!clean.headers.get("cache-control")?.includes("no-store")||!clean.headers.get("content-security-policy")?.includes("nonce-"))throw Error("Invalid OAuth return policy");
const root=await api("login",{email:"admin",password:process.env.MAILBRIDGE_ADMIN_PASSWORD});
const accounts={super:root};
for(const role of ["operator","admin"]){
 const user={email:role+"@example.com", password:crypto.randomUUID()};
 await api("usuarios/criar",{...user,role},root);
 const first=await fetch("http://localhost:3000/api/login",{method:"POST",headers:{host,"x-mailbridge":"panel","content-type":"application/json"},body:JSON.stringify(user)});
 if(first.status!==428||!(await first.json()).changePassword||first.headers.getSetCookie().some(c=>c.match(/^__Host-mailbridge=.+?;/)))throw Error("Initial password must be changed before session creation");
 accounts[role]=await api("login",{...user,newPassword:crypto.randomUUID()});
}
const html=await (await check("/app/accounts",200,root)).text();
const entry=html.match(/src="(\/private\/panel-[\w-]+\.js)"/)?.[1];
if(!entry)throw Error("Missing entry script");
const js=await (await check(entry,200,root)).text();
for(const [level,page,pattern] of [["session","accounts",null],["admin","users",/admin\/AdminUsers-[\w-]+\.js/],["super","platform",/super\/SuperAdmin-[\w-]+\.js/]]){
 const asset=pattern?"/"+js.match(pattern)?.[0]:entry;
 if(!asset||asset.includes("undefined"))throw Error("Missing bundle: "+level);
 await check("/app/"+page,302);
 await check(asset,401);
 await check(asset,401,"","HEAD");
 for(const [role,cookie] of Object.entries(accounts)){
  const allowed=role==="super"||level==="session"||role===level;
  await check("/app/"+page,allowed?200:403,cookie);
  await check(asset,allowed?200:403,cookie);
 }
 console.log("OK",level,"HTML + JS");
}
for(const cookie of Object.values(accounts)){
 await api("logout",{},cookie);
 await check(entry,401,cookie);
}
console.log("Logout OK");
JS
docker stop -t 2 "$api" >/dev/null
api=""
docker run --rm --network "$net" "$api_image" bun -e '
const get=path=>fetch("http://testweb:3000"+path,{headers:{host:"mailbridge.test"},redirect:"manual"});
if((await get("/app/accounts")).status<500||!(await get("/")).ok) throw Error("Unexpected authorization during outage");
console.log("API offline: restricted page denied, public page available");
'

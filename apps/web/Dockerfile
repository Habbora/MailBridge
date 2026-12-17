FROM oven/bun:1.4.5 AS base
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/mcp/package.json apps/mcp/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
FROM base AS frontend
RUN bun install --frozen-lockfile --ignore-scripts
COPY apps/web apps/web
COPY packages/core/tools.ts packages/core/
RUN bun --bun run build
FROM oven/bun:1.4.5
LABEL org.opencontainers.image.title="MailBridge Frontend"
WORKDIR /app
COPY --from=frontend /app/apps/web/dist dist
COPY apps/web/server.ts ./
COPY apps/web/docs-path.ts ./
ENV PORT=3000
EXPOSE 3000
USER bun
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["bun","-e","const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/healthz');process.exit(r.ok?0:1)"]
CMD ["bun","server.ts"]

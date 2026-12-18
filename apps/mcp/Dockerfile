FROM oven/bun:1.4.5 AS base
LABEL org.opencontainers.image.title="MailBridge MCP"
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/mcp/package.json apps/mcp/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN bun install --production --frozen-lockfile --ignore-scripts
ENV PORT=3000 BIND=0.0.0.0
EXPOSE 3000
COPY apps/mcp apps/mcp
COPY packages/core/origin.ts packages/core/tools.ts packages/core/mcp-*.ts packages/core/
USER bun
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["bun","-e","const r=await fetch('http://127.0.0.1:'+process.env.PORT+'/healthz');process.exit(r.ok?0:1)"]
CMD ["bun","apps/mcp/server.ts"]

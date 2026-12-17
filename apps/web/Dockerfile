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
RUN bun --bun run build
FROM oven/bun:1.4.5
WORKDIR /app
COPY --from=frontend /app/apps/web/dist dist
COPY apps/web/server.ts ./
ENV PORT=3000
EXPOSE 3000
USER bun
CMD ["bun","server.ts"]

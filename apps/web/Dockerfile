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
COPY mailbridge mailbridge
COPY packages/core/tools.ts packages/core/mcp-english.ts packages/core/delivery-status.ts packages/core/
COPY packages/db/platform-types.ts packages/db/
RUN bun --bun run build && bun apps/web/nginx-routes.ts > /tmp/web-routes.conf
FROM nginx:stable-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3
LABEL org.opencontainers.image.title="MailBridge Frontend"
COPY --from=frontend /app/apps/web/dist /srv/web/
COPY --from=frontend /tmp/web-routes.conf /etc/nginx/web-routes.conf
COPY apps/web/nginx.conf /etc/nginx/mailbridge.template
COPY apps/web/nginx-auth.conf /etc/nginx/nginx-auth.conf
COPY apps/web/start-nginx.sh /usr/local/bin/start-mailbridge
RUN sed -i 's/\r$//' /usr/local/bin/start-mailbridge && chmod 0555 /usr/local/bin/start-mailbridge
ENV PORT=3000
EXPOSE 3000
USER nginx
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD wget -q -O - "http://127.0.0.1:$PORT/healthz" | grep -q ok
ENTRYPOINT ["/bin/sh","/usr/local/bin/start-mailbridge"]

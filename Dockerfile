FROM oven/bun:1.4.5
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/api/package.json apps/api/
COPY apps/mcp/package.json apps/mcp/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY controle.mjs provedores.mjs central.mjs painel.html painel.js leitor.mjs main.mjs ./
ENTRYPOINT ["bun","/app/main.mjs"]
CMD ["monitorar"]

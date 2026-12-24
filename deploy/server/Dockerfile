# GraceLink API + site builder for a Linux server (see deploy/server/README.md).
# Build context: the repository root.
FROM node:22-bookworm-slim

ENV ASTRO_TELEMETRY_DISABLED=1 NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
RUN mkdir -p /app /data /site && chown node:node /app /data /site
WORKDIR /app
USER node

# dependencies first, so code changes don't reinstall them
COPY --chown=node:node package.json package-lock.json ./
COPY --chown=node:node apps/api/package.json apps/api/
COPY --chown=node:node apps/web/package.json apps/web/
COPY --chown=node:node packages/core/package.json packages/core/
# only what the API and the site build need: no test tools, no Cloudflare tools
RUN npm ci --no-audit --omit=dev

COPY --chown=node:node . .
# A first build of the site ships in the image: the server publishes it at once on first start,
# then rebuilds it with the live content from the database.
RUN npm run build:web

ENV NODE_ENV=production DATA_DIR=/data SITE_DIR=/site PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--experimental-sqlite", "--disable-warning=ExperimentalWarning", "--import", "tsx", "apps/api/server/node.ts"]

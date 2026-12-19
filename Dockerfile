# AuditDeck — long-running Node + headless Chromium engine.
# Needs a container host (Render/Railway/Fly/VM), NOT serverless:
# audits take minutes, launch a real browser, and write screenshots/PDFs.
FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    PORT=4173 \
    AUDITDECK_DATA_DIR=/app/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev \
 && npx playwright-core install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/*

COPY server ./server
COPY public ./public
RUN mkdir -p /app/data/shots

EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4173)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]

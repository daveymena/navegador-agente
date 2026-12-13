FROM node:22-bookworm
WORKDIR /app

# Dependencias de sistema y Chromium de Playwright
COPY package*.json ./
RUN npm ci --omit=dev \
  && npx playwright install --with-deps chromium

# Todos los módulos: un .mjs nuevo no puede quedarse fuera de la imagen.
COPY *.mjs ./
COPY public ./public
COPY docs ./docs
COPY README.md ./
COPY scripts ./scripts

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    CHROME_CHANNEL=chromium \
    HEADLESS=1 \
    AUTO_START_BROWSER=1 \
    ALLOW_EXTERNAL_BROWSING=1 \
    ALLOW_PRIVATE_NETWORK=0 \
    PERSIST_LLM_KEY=1 \
    DATA_DIR=/app/data

RUN apt-get update \
  && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini adopta a Chromium y recoge procesos zombi si el navegador muere mal.
ENTRYPOINT ["tini", "--"]
CMD ["node", "server.mjs"]

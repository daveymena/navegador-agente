FROM node:22-bookworm
WORKDIR /app

# Prueba aislada con Google Chrome estable
COPY package*.json ./
RUN npm ci --omit=dev \
  && npx playwright install --with-deps chrome \
  && /opt/google/chrome/chrome --version

# Todos los módulos: un .mjs nuevo no puede quedarse fuera de la imagen.
COPY *.mjs ./
COPY public ./public
COPY docs ./docs
COPY README.md ./
COPY scripts ./scripts

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=127.0.0.1 \
    CHROME_CHANNEL=chrome \
    PLAYWRIGHT_EXECUTABLE_PATH=/opt/google/chrome/chrome \
    HEADLESS=0 \
    AUTO_START_BROWSER=1 \
    ALLOW_EXTERNAL_BROWSING=1 \
    ALLOW_PRIVATE_NETWORK=0 \
    PERSIST_LLM_KEY=0 \
    DATA_DIR=/app/data

RUN apt-get update \
  && apt-get install -y --no-install-recommends tini xvfb xauth zbar-tools \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/data
VOLUME ["/app/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# tini adopta a Chromium y recoge procesos zombi si el navegador muere mal.
ENTRYPOINT ["tini", "--"]
CMD ["xvfb-run", "-a", "-s", "-screen 0 1280x900x24", "node", "wa-staging-probe.mjs"]

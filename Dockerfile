FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
# عند غياب حزمة SQLite الجاهزة نبنيها بأدوات ديبيان.
RUN set -eu; \
    export npm_package_config_node_gyp_nodedir=/usr/local; \
    if ! npm ci --omit=dev --no-audit --no-fund --fetch-retries=1; then \
      apt-get update; \
      apt-get install -y --no-install-recommends python3 make g++; \
      npm ci --omit=dev --no-audit --no-fund --fetch-retries=1; \
      apt-get purge -y --auto-remove python3 make g++; \
      rm -rf /var/lib/apt/lists/*; \
    fi; \
    npm cache clean --force; \
    node -e "new (require('better-sqlite3'))(':memory:').close(); require('@napi-rs/canvas').createCanvas(1, 1)"
# لا يدخل ملف البيئة أو قاعدة البيانات في صورة البوت.
COPY . ./
RUN node --check index.js && node -e "require('./utils/ticketCard');require('node:fs').accessSync('assets/ticket-panel.png')"
CMD ["node", "index.js", "--register"]

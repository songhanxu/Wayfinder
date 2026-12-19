FROM node:22-bookworm-slim AS web
WORKDIR /build
COPY package*.json tsconfig.json vite.config.ts index.html ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /srv/lushu
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787
COPY package.json ./
COPY server ./server
COPY src/lib ./src/lib
COPY site ./site
COPY legal ./legal
COPY ops/backup.sh ops/restore.sh ./ops/
COPY --from=web /build/dist ./dist
USER node
CMD ["node","--experimental-strip-types","--experimental-sqlite","--no-warnings","server/index.ts","--serve-dist"]

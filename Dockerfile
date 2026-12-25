FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json vite.config.ts ./
COPY shared ./shared
COPY server ./server
COPY client ./client
RUN npm run build && npm prune --offline --omit=dev --no-audit --no-fund

FROM debian:bookworm-slim
WORKDIR /app
ENV NODE_ENV=production STACK_HOST=0.0.0.0 PORT=3210 STACK_DB_DIR=/data/db STACK_PHOTO_DIR=/data/photos
COPY --from=build /usr/local/bin/node /usr/local/bin/node
RUN node --version
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER 1000:1000
EXPOSE 3210
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:3210/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","dist/server/index.js"]

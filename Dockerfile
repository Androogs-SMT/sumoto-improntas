# Imagen única para producción: API + frontend compilado. Ponga HTTPS delante (proxy inverso).
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ .
RUN npm run build

FROM node:22-slim AS api
WORKDIR /api
COPY backend/package*.json ./
RUN npm ci
COPY backend/ .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production WEB_DIR=/app/web STORAGE_DIR=/app/uploads
COPY --from=api /api/node_modules ./node_modules
COPY --from=api /api/dist ./dist
COPY --from=api /api/assets ./assets
COPY --from=api /api/package.json ./
COPY --from=web /web/dist ./web
RUN mkdir uploads && chown node uploads
USER node
EXPOSE 4000
CMD ["sh", "-c", "node dist/db/migrate.js && (node dist/db/seed.js || echo 'Seed omitido: defina ADMIN_EMAIL y ADMIN_PASSWORD para crear el administrador') && node dist/server.js"]

# Servidor MCP de Mostrador (transporte HTTP). Node 20, compilado con tsc; no usa tsx en producción.

FROM node:20-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# Incluye devDependencies: typescript hace falta para compilar.
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && test -f dist/http.js && npm prune --omit=dev

FROM node:20-bookworm-slim
ENV NODE_ENV=production \
    MCP_PORT=8787 \
    MCP_HOST=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 8787
CMD ["node", "dist/http.js"]

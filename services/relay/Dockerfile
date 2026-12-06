# The relay. Build from the repository root:
#   docker build -f services/relay/Dockerfile -t twin-relay .
# Run behind TLS (wss://), with one key per workspace:
#   docker run -d -p 8787:8787 -e RELAY_KEYS="workspace:long-random-key" twin-relay
FROM node:22-alpine AS build
WORKDIR /src
COPY package-lock.json ./
COPY services/relay services/relay
RUN cd services/relay && npm install --no-save --no-package-lock esbuild@0.28.2 ws@8.23.1 && node build.mjs

FROM node:22-alpine
WORKDIR /app
COPY --from=build /src/services/relay/dist/main.mjs ./
USER node
ENV PORT=8787 NODE_ENV=production
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8787/health >/dev/null || exit 1
CMD ["node", "main.mjs"]

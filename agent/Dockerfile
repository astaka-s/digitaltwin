# The on-site agent. Build from the repository root:
#   docker build -f agent/Dockerfile -t twin-agent .
# Run (values from the Studio's Agents tab):
#   docker run -d --name twin-agent --restart unless-stopped -v twin-agent-data:/data \
#     -e TWIN_RELAY=wss://relay.example.com -e TWIN_WORKSPACE=… -e TWIN_AGENT_ID=… -e TWIN_PAIRING_CODE=… twin-agent

FROM node:22-alpine AS build
WORKDIR /src
RUN npm install --no-save --no-package-lock esbuild@0.28.2
COPY package-lock.json ./
COPY packages/contracts packages/contracts
COPY packages/runtime packages/runtime
COPY packages/connectors packages/connectors
COPY agent/package.json agent/build.mjs agent/
COPY agent/src agent/src
RUN NODE_PATH=/src/node_modules node agent/build.mjs

FROM node:22-alpine
RUN apk add --no-cache ffmpeg tini
WORKDIR /app
COPY --from=build /src/agent/dist/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/agent/dist/main.mjs /src/agent/dist/main.mjs.map ./
RUN mkdir -p /data && chown node:node /data
USER node
ENV TWIN_DATA=/data TWIN_CONTAINER=1 NODE_ENV=production
VOLUME /data
# Alive = the agent wrote its heartbeat in the last 30 s (a lost link is not a reason to restart it).
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "process.exit(Date.now()-Number(require('fs').readFileSync('/data/alive','utf8'))<30000?0:1)"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "main.mjs"]

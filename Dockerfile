# syntax=docker/dockerfile:1

FROM node:22-slim AS builder
WORKDIR /app

COPY package.json tsconfig.json firebase-applet-config.json ./
COPY packages/space-spec/package.json ./packages/space-spec/
COPY apps/fluid-workspace/package.json ./apps/fluid-workspace/
COPY apps/space-mango-web/package.json ./apps/space-mango-web/

RUN npm install --no-audit --no-fund

COPY packages ./packages
COPY src ./src
COPY scripts ./scripts
COPY apps/space-mango-web ./apps/space-mango-web
COPY apps/fluid-workspace ./apps/fluid-workspace

RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/firebase-applet-config.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/packages/space-spec/package.json ./packages/space-spec/
COPY --from=builder --chown=node:node /app/packages/space-spec/dist ./packages/space-spec/dist
COPY --from=builder --chown=node:node /app/apps/fluid-workspace ./apps/fluid-workspace
COPY --from=builder --chown=node:node /app/apps/space-mango-web/dist ./apps/space-mango-web/dist

USER node
EXPOSE 3000

CMD ["node", "apps/fluid-workspace/server.js"]

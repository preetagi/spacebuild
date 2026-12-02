# syntax=docker/dockerfile:1

FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.json firebase-applet-config.json ./
COPY packages/ ./packages/
COPY apps/fluid-workspace/package.json ./apps/fluid-workspace/package.json
COPY apps/space-mango-web/package.json ./apps/space-mango-web/package.json
RUN npm ci --no-audit --no-fund

COPY src/ ./src/
COPY scripts/ ./scripts/
COPY supabase/ ./supabase/
COPY apps/space-mango-web/ ./apps/space-mango-web/
COPY apps/fluid-workspace/ ./apps/fluid-workspace/
RUN npm run build

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/firebase-applet-config.json ./firebase-applet-config.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/scripts/migrate-production.mjs ./scripts/migrate-production.mjs
COPY --from=builder --chown=node:node /app/supabase/migrations ./supabase/migrations
COPY --from=builder --chown=node:node /app/apps/fluid-workspace ./apps/fluid-workspace
COPY --from=builder --chown=node:node /app/apps/space-mango-web/dist ./apps/space-mango-web/dist

USER node
EXPOSE 3000
CMD ["node", "apps/fluid-workspace/server.js"]

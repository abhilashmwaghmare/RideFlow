# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY backend/driver-service/package.json backend/driver-service/tsconfig.json ./backend/driver-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/driver-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY backend/driver-service/src ./backend/driver-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/driver-service && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8003

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/backend/driver-service/package.json ./backend/driver-service/package.json
COPY --from=builder /app/backend/driver-service/dist ./backend/driver-service/dist

USER node
EXPOSE 8003

CMD ["node", "backend/driver-service/dist/index.js"]

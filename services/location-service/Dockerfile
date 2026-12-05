# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/location-service/package.json services/location-service/tsconfig.json ./services/location-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/location-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/location-service/src ./services/location-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/location-service && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8006

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/location-service/package.json ./services/location-service/package.json
COPY --from=builder /app/services/location-service/dist ./services/location-service/dist

USER node
EXPOSE 8006

CMD ["node", "services/location-service/dist/index.js"]

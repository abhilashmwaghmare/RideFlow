# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/api-gateway/package.json services/api-gateway/tsconfig.json ./services/api-gateway/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/api-gateway --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/api-gateway/src ./services/api-gateway/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/api-gateway && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8000

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/api-gateway/package.json ./services/api-gateway/package.json
COPY --from=builder /app/services/api-gateway/dist ./services/api-gateway/dist

USER node
EXPOSE 8000

CMD ["node", "services/api-gateway/dist/index.js"]

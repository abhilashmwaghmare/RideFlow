# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/fare-payment-service/package.json services/fare-payment-service/tsconfig.json ./services/fare-payment-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/fare-payment-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/fare-payment-service/src ./services/fare-payment-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/fare-payment-service && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8007

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/fare-payment-service/package.json ./services/fare-payment-service/package.json
COPY --from=builder /app/services/fare-payment-service/dist ./services/fare-payment-service/dist

USER node
EXPOSE 8007

CMD ["node", "services/fare-payment-service/dist/index.js"]

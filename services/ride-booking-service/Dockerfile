# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/ride-booking-service/package.json services/ride-booking-service/tsconfig.json ./services/ride-booking-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/ride-booking-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/ride-booking-service/src ./services/ride-booking-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/ride-booking-service && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8004

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/ride-booking-service/package.json ./services/ride-booking-service/package.json
COPY --from=builder /app/services/ride-booking-service/dist ./services/ride-booking-service/dist

USER node
EXPOSE 8004

CMD ["node", "services/ride-booking-service/dist/index.js"]

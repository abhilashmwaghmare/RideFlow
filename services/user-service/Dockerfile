# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/user-service/package.json services/user-service/tsconfig.json ./services/user-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/user-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/user-service/src ./services/user-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/user-service && \
    npm prune --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8002

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/user-service/package.json ./services/user-service/package.json
COPY --from=builder /app/services/user-service/dist ./services/user-service/dist

USER node
EXPOSE 8002

CMD ["node", "services/user-service/dist/index.js"]

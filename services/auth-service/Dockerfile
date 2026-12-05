# syntax=docker/dockerfile:1.7
# Stage 1: Build shared + auth-service TypeScript into compiled JS
FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY shared/package.json shared/tsconfig.json ./shared/
COPY services/auth-service/package.json services/auth-service/tsconfig.json ./services/auth-service/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund --workspace=@rideflow/shared --workspace=@rideflow/auth-service --include-workspace-root=false

COPY shared/src ./shared/src
COPY services/auth-service/src ./services/auth-service/src

RUN npm run build --workspace=@rideflow/shared && \
    npm run build --workspace=@rideflow/auth-service && \
    npm prune --omit=dev

# Stage 2: Minimal production runtime (64m mem_limit, 48m V8 heap cap)
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NODE_OPTIONS="--max-old-space-size=48"
ENV PORT=8001

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/shared/package.json ./shared/package.json
COPY --from=builder /app/shared/dist ./shared/dist
COPY --from=builder /app/services/auth-service/package.json ./services/auth-service/package.json
COPY --from=builder /app/services/auth-service/dist ./services/auth-service/dist

USER node
EXPOSE 8001

CMD ["node", "services/auth-service/dist/index.js"]

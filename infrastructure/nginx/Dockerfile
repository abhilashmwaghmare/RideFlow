# syntax=docker/dockerfile:1.7
# Stage 1: Build all 3 React 18 Vite apps into static dist/ bundles
FROM node:20-alpine AS frontend-builder
WORKDIR /app

COPY package.json ./
COPY frontend/customer-app/package.json ./frontend/customer-app/
COPY frontend/driver-app/package.json ./frontend/driver-app/
COPY frontend/admin-dashboard/package.json ./frontend/admin-dashboard/

RUN --mount=type=cache,target=/root/.npm npm install --no-audit --no-fund \
    --workspace=@rideflow/customer-app \
    --workspace=@rideflow/driver-app \
    --workspace=@rideflow/admin-dashboard \
    --include-workspace-root=false

COPY frontend/customer-app ./frontend/customer-app
COPY frontend/driver-app ./frontend/driver-app
COPY frontend/admin-dashboard ./frontend/admin-dashboard

RUN npm run build --workspace=@rideflow/customer-app && \
    npm run build --workspace=@rideflow/driver-app && \
    npm run build --workspace=@rideflow/admin-dashboard

# Stage 2: Minimal Nginx 1.27 Alpine serving ONLY pre-built static bundles (32m RAM cap, zero Vite dev servers)
FROM nginx:1.27-alpine AS runner

COPY infrastructure/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-builder /app/frontend/customer-app/dist /usr/share/nginx/html/customer
COPY --from=frontend-builder /app/frontend/driver-app/dist /usr/share/nginx/html/driver
COPY --from=frontend-builder /app/frontend/admin-dashboard/dist /usr/share/nginx/html/admin

EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]

# RIDEFLOW — Custom Domain & Free HTTPS/SSL Integration Guide

This step-by-step guide shows how to connect your own domain (e.g., `rideflow.yourdomain.com` or `yourdomain.com`) with **HTTPS (`https://`) and secure WebSockets (`wss://`)** for both **AWS EC2 (Docker Compose)** and **Kubernetes**.

---

## Step 1 — Point Your Domain DNS to Your Server IP

In your DNS provider (**Cloudflare**, **AWS Route 53**, **GoDaddy**, **Namecheap**, etc.), create DNS `A` record(s):

| Record Type | Host / Name | Value / Points To | TTL |
|---|---|---|---|
| `A` | `@` *(or `rideflow` for subdomain)* | `<YOUR_EC2_PUBLIC_IP>` *(or K8s Ingress LoadBalancer IP)* | `Auto` / `300` |
| `A` *(optional)* | `www` | `<YOUR_EC2_PUBLIC_IP>` | `Auto` / `300` |

Verify DNS propagation from your machine before configuring SSL:
```bash
nslookup rideflow.yourdomain.com
# Expected: returns <YOUR_EC2_PUBLIC_IP>
```

---

## Step 2 — Update RIDEFLOW Configuration Files for Your Domain

Make these **2 exact file changes** on your server:

### 1. Update `.env` (CORS & App Mode)
Edit `/opt/rideflow/.env`:
```dotenv
APP_MODE=AWS_MODE
CORS_ORIGIN=https://rideflow.yourdomain.com,http://rideflow.yourdomain.com
```
> [!IMPORTANT]
> `CORS_ORIGIN` is read by `api-gateway`, `location-service` (Socket.IO), and `notification-service` (Socket.IO). If your exact domain is missing here, browser API calls or real-time map WebSockets will fail with CORS errors.

### 2. Update `infrastructure/nginx/default.conf` (`server_name`)
Change `server_name _;` in `infrastructure/nginx/default.conf` to your domain:
```nginx
server {
    listen 80;
    server_name rideflow.yourdomain.com;
    ...
}
```
Restart the updated containers:
```bash
docker compose --profile light up -d api-gateway location-service notification-service nginx
```

---

## Step 3 — Enable Free HTTPS / SSL (Choose Option A, B, or C)

### Option A — Cloudflare Free SSL (Recommended for AWS Free-Tier `t3.micro` — `0` Extra EC2 RAM!)

This is the fastest, cleanest production approach for a 1 GiB RAM EC2 host because Cloudflare handles TLS termination, DDoS protection, and free automatic certificate renewal at the edge:

1. Add your domain to a free **Cloudflare** account and update your registrar's nameservers to Cloudflare.
2. In **Cloudflare -> DNS -> Records**, ensure your `A` record for `rideflow.yourdomain.com` -> `<EC2_PUBLIC_IP>` has **Proxy status = Proxied (Orange Cloud)**.
3. In **Cloudflare -> SSL/TLS -> Overview**:
   - Quick start: set mode to **Flexible** (Cloudflare serves `https://` to users and talks HTTP `:80` to EC2), **OR**
   - Production-strict (recommended): go to **SSL/TLS -> Origin Server -> Create Certificate**, save the Origin Cert & Key to `/opt/rideflow/certs/origin.pem` and `/opt/rideflow/certs/origin.key`, enable SSL on port `443` (see Option B Nginx block below), and set Cloudflare SSL mode to **Full (strict)**.
4. In **Cloudflare -> SSL/TLS -> Edge Certificates**, turn ON **Always Use HTTPS**.
5. In **Cloudflare -> Network**, verify **WebSockets** is **ON** (enabled by default — required for `/socket.io/location/` and `/socket.io/notifications/`).

---

### Option B — Direct Let's Encrypt SSL on EC2 via Certbot (No Cloudflare Required)

Use this if you manage DNS directly in **Route 53**, **GoDaddy**, or **Namecheap** and want HTTPS directly on EC2 port `443`.

#### 1. Ensure AWS Security Group Allows Ports `80` and `443`
Verify in AWS EC2 Security Group Inbound Rules (already included in `infrastructure/terraform/main.tf`):
- TCP `80` from `0.0.0.0/0` (needed for HTTP-01 challenge + HTTPS redirect)
- TCP `443` from `0.0.0.0/0`

#### 2. Issue Free Let's Encrypt Certificate on EC2
SSH into EC2 and run Certbot standalone (pauses Nginx briefly for ~15 seconds):
```bash
sudo apt-get update -y && sudo apt-get install -y certbot

cd /opt/rideflow
docker compose --profile light stop nginx

sudo certbot certonly --standalone \
  -d rideflow.yourdomain.com \
  --non-interactive --agree-tos -m admin@yourdomain.com
```
Certificates are saved to:
- `/etc/letsencrypt/live/rideflow.yourdomain.com/fullchain.pem`
- `/etc/letsencrypt/live/rideflow.yourdomain.com/privkey.pem`

#### 3. Expose Port `443` & Mount Certs in `docker-compose.yml`
Under the `nginx:` service in `docker-compose.yml`, add port `443` and read-only certificate mount:
```yaml
  nginx:
    ports:
      - "${PUBLIC_PORT:-80}:80"
      - "443:443"
    volumes:
      - ./infrastructure/nginx/default.conf:/etc/nginx/conf.d/default.conf:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
```

#### 4. Enable HTTPS + HTTP→HTTPS Redirect in `infrastructure/nginx/default.conf`
Replace the `server { listen 80; ... }` header with a redirect server + HTTPS `443` server (keeping all `location` blocks unchanged):
```nginx
server {
    listen 80;
    server_name rideflow.yourdomain.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name rideflow.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/rideflow.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/rideflow.yourdomain.com/privkey.pem;
    ssl_protocols       TLSv1.2 TLSv1.3;
    ssl_prefer_server_ciphers on;

    # Keep all existing RideFlow headers, gzip, /healthz, /api/, /socket.io/*, /, /driver/, /admin/ blocks here!
    ...
}
```
Start Nginx back up:
```bash
docker compose --profile light up -d nginx
```

#### 5. Configure Automatic 90-Day Renewal Cron
```bash
sudo crontab -e
```
Add this line (renews certs automatically at 3:15 AM daily and reloads Nginx):
```cron
15 3 * * * certbot renew --pre-hook "docker compose -f /opt/rideflow/docker-compose.yml --profile light stop nginx" --post-hook "docker compose -f /opt/rideflow/docker-compose.yml --profile light start nginx" --quiet
```

---

### Option C — Custom Domain & TLS on Kubernetes (Ingress + `cert-manager`)

1. **Install `cert-manager`** in your cluster:
   ```bash
   kubectl apply -f https://github.com/cert-manager/cert-manager/releases/latest/download/cert-manager.yaml
   ```
2. **Create a Let's Encrypt `ClusterIssuer`:**
   ```yaml
   apiVersion: cert-manager.io/v1
   kind: ClusterIssuer
   metadata:
     name: letsencrypt-prod
   spec:
     acme:
       server: https://acme-v02.api.letsencrypt.org/directory
       email: admin@yourdomain.com
       privateKeySecretRef:
         name: letsencrypt-prod-key
       solvers:
         - http01:
             ingress:
               class: nginx
   ```
3. **Update `infrastructure/kubernetes/07-ingress.yaml`** (or `infrastructure/helm/rideflow/values.yaml` -> `ingress.host`):
   ```yaml
   metadata:
     annotations:
       cert-manager.io/cluster-issuer: "letsencrypt-prod"
       nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
       nginx.ingress.kubernetes.io/proxy-send-timeout: "3600"
   spec:
     ingressClassName: nginx
     tls:
       - hosts:
           - rideflow.yourdomain.com
         secretName: rideflow-tls-cert
     rules:
       - host: rideflow.yourdomain.com
         ...
   ```
4. **Update `CORS_ORIGIN`** in `infrastructure/kubernetes/01-configmap.yaml` (or Helm `values.yaml`):
   ```yaml
   CORS_ORIGIN: "https://rideflow.yourdomain.com"
   ```
5. **Re-apply:**
   ```bash
   kubectl apply -f infrastructure/kubernetes/01-configmap.yaml -f infrastructure/kubernetes/07-ingress.yaml
   kubectl -n rideflow rollout restart deploy/api-gateway deploy/location-service deploy/notification-service
   ```

---

## Step 4 — Verify Custom Domain, HTTPS & Secure WebSockets (`wss://`)

Run these checks from your local machine:
```bash
# 1. Verify HTTPS certificate & Nginx edge health
curl -fsS https://rideflow.yourdomain.com/healthz

# 2. Verify API Gateway & all 9 backend services over HTTPS
curl -fsS https://rideflow.yourdomain.com/api/health | jq

# 3. Run full 10-step E2E ride workflow smoke test against your live domain!
./scripts/smoke-test.sh https://rideflow.yourdomain.com
```
Open in your browser and confirm the padlock icon + live map updates:
- Customer App: `https://rideflow.yourdomain.com/`
- Driver App: `https://rideflow.yourdomain.com/driver/`
- Admin Dashboard: `https://rideflow.yourdomain.com/admin/`

### Common Domain Troubleshooting
| Symptom | Cause | Exact Fix |
|---|---|---|
| Browser shows `CORS policy` error | `CORS_ORIGIN` in `.env` still set to `http://localhost` | Set `CORS_ORIGIN=https://rideflow.yourdomain.com` in `.env` and restart `api-gateway`, `location-service`, `notification-service` |
| Map loads, but live driver marker doesn't move | WebSocket blocked (`wss://` upgrade failed) | Confirm Cloudflare **WebSockets = ON** and Nginx keeps `Upgrade` / `Connection` headers on `/socket.io/location/` |
| `502 Bad Gateway` on `/api/*` | Backend containers still booting | Wait 15s and inspect `docker compose --profile light ps` & `docker compose logs api-gateway` |

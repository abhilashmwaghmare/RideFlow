#!/usr/bin/env bash
# ==============================================================================
# RIDEFLOW — AWS Free Tier EC2 Bootstrap Script (t2.micro / t3.micro — 1 GiB RAM)
# Supports Ubuntu 22.04/24.04 and Amazon Linux 2023.
# - Configures 4 GiB disk swap (/swapfile) with vm.swappiness=20
# - Installs Docker Engine + Docker Compose v2 plugin + jq + git
# - Caps Docker JSON log file sizes to protect 20 GiB EBS storage
# ==============================================================================

set -euo pipefail

SWAP_SIZE_GB="${SWAP_SIZE_GB:-4}"
TARGET_USER="${SUDO_USER:-${USER}}"

echo "==> [1/4] Configuring ${SWAP_SIZE_GB} GiB disk swap for 1 GiB RAM survival..."
if ! swapon --show | grep -q "/swapfile"; then
  if [ ! -f /swapfile ]; then
    sudo fallocate -l "${SWAP_SIZE_GB}G" /swapfile || sudo dd if=/dev/zero of=/swapfile bs=1M count=$((SWAP_SIZE_GB * 1024))
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile
  fi
  sudo swapon /swapfile
  if ! grep -q "^/swapfile " /etc/fstab; then
    echo "/swapfile none swap sw 0 0" | sudo tee -a /etc/fstab >/dev/null
  fi
  sudo sysctl -w vm.swappiness=20 >/dev/null
  if ! grep -q "^vm.swappiness=" /etc/sysctl.conf; then
    echo "vm.swappiness=20" | sudo tee -a /etc/sysctl.conf >/dev/null
  fi
  echo "    Swap enabled:"
  swapon --show
else
  echo "    Swap /swapfile already active."
fi

echo "==> [2/4] Installing Docker Engine, Docker Compose v2, git, and jq..."
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl git jq
  if ! command -v docker >/dev/null 2>&1; then
    curl -fsSL https://get.docker.com | sudo sh
  fi
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf update -y
  sudo dnf install -y docker git jq curl
  sudo systemctl enable --now docker
  if ! docker compose version >/dev/null 2>&1; then
    sudo mkdir -p /usr/local/lib/docker/cli-plugins
    sudo curl -SL "https://github.com/docker/compose/releases/download/v2.29.7/docker-compose-linux-$(uname -m)" \
      -o /usr/local/lib/docker/cli-plugins/docker-compose
    sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
  fi
else
  echo "Unsupported package manager. Install Docker + Compose v2 manually." >&2
  exit 1
fi

sudo usermod -aG docker "${TARGET_USER}" || true

echo "==> [3/4] Configuring Docker log rotation (10m x 3 files)..."
sudo mkdir -p /etc/docker
sudo tee /etc/docker/daemon.json >/dev/null <<'JSON'
{
  "log-driver": "json-file",
  "log-opts": {
    "max-size": "10m",
    "max-file": "3"
  }
}
JSON
sudo systemctl enable --now docker
sudo systemctl restart docker

echo "==> [4/4] Bootstrap verification..."
free -h
docker --version
docker compose version

echo ""
echo "RIDEFLOW EC2 bootstrap complete! Next steps:"
echo "  1. Re-login (or run 'newgrp docker') so group membership takes effect."
echo "  2. cp .env.example .env && edit secrets (APP_MODE=AWS_MODE, EVENT_BUS=redis)"
echo "  3. docker compose --profile light up -d --build"
echo "  4. ./scripts/smoke-test.sh http://localhost"

#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

echo "=== Alira One-Click Setup ==="

# 1. Verify Docker & Compose v2
if ! command -v docker >/dev/null 2>&1; then
  echo "ERROR: Docker is not installed. Install Docker Desktop (Windows/macOS) or Docker Engine (Linux)." >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: 'docker compose' plugin is missing. Update Docker to a version with Compose v2." >&2
  exit 1
fi

# Helper: generate 64-char hex secret
gen_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  elif command -v python3 >/dev/null 2>&1; then
    python3 -c "import secrets; print(secrets.token_hex(32))"
  else
    head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'
  fi
}

# Helper: safely set KEY=VALUE in .env (no eval/sed delimiter issues)
set_env() {
  local key="$1" val="$2" file=".env"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$file" "$key" "$val" <<'PY'
import sys
path, key, val = sys.argv[1], sys.argv[2], sys.argv[3]
lines = open(path, 'r', encoding='utf-8').read().splitlines(True)
found = False
out = []
for line in lines:
    if line.startswith(f"{key}="):
        out.append(f"{key}={val}\n")
        found = True
    else:
        out.append(line)
if not found:
    if out and not out[-1].endswith('\n'):
        out[-1] += '\n'
    out.append(f"{key}={val}\n")
open(path, 'w', encoding='utf-8').write(''.join(out))
PY
  else
    grep -v "^${key}=" "$file" > "${file}.tmp" || true
    printf '%s=%s\n' "$key" "$val" >> "${file}.tmp"
    mv "${file}.tmp" "$file"
  fi
}

# 2. Initialize .env if missing
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example"
  set_env "SESSION_SECRET" "$(gen_secret)"
  set_env "ADMIN_DEV_KEY" "$(gen_secret)"
  set_env "TURN_SECRET" "$(gen_secret)"
  set_env "OIDC_ENCRYPTION_KEY" "$(gen_secret)"
  echo "Generated SESSION_SECRET, ADMIN_DEV_KEY, TURN_SECRET, and OIDC_ENCRYPTION_KEY."
else
  echo "Using existing .env (keeping current secrets)."
fi

# 3. Ask for domain or localhost (supports APP_URL_INPUT env override for non-interactive runs)
DEFAULT_DOMAIN="localhost"
if [ -n "${APP_URL_INPUT:-}" ]; then
  RAW_DOMAIN="$APP_URL_INPUT"
elif [ -t 0 ]; then
  read -r -p "Enter your domain (e.g. alira.example.com) or press Enter for localhost: " RAW_DOMAIN || true
  RAW_DOMAIN="${RAW_DOMAIN:-$DEFAULT_DOMAIN}"
else
  RAW_DOMAIN="$DEFAULT_DOMAIN"
fi

RAW_DOMAIN="${RAW_DOMAIN%/}"
if [[ "$RAW_DOMAIN" == http://* || "$RAW_DOMAIN" == https://* ]]; then
  APP_URL="$RAW_DOMAIN"
  APP_DOMAIN="${RAW_DOMAIN#http://}"
  APP_DOMAIN="${APP_DOMAIN#https://}"
  APP_DOMAIN="${APP_DOMAIN%%/*}"
  APP_DOMAIN="${APP_DOMAIN%%:*}"
elif [ "$RAW_DOMAIN" = "localhost" ] || [ "$RAW_DOMAIN" = "127.0.0.1" ]; then
  APP_URL="http://${RAW_DOMAIN}:3100"
  APP_DOMAIN="$RAW_DOMAIN"
else
  APP_URL="https://${RAW_DOMAIN}"
  APP_DOMAIN="$RAW_DOMAIN"
fi

set_env "APP_URL" "$APP_URL"
set_env "APP_DOMAIN" "$APP_DOMAIN"
echo "Set APP_URL=$APP_URL"

# 4. Prepare runtime folders
mkdir -p data/vault

# 5. Build and start Alira
echo "Building and starting Alira..."
docker compose up -d --build

echo ""
echo "=== Alira is starting! ==="
echo "Local URL:      http://localhost:3100"
echo "Configured URL: $APP_URL"
echo ""
echo "Optional profiles you can enable later:"
echo "  TLS (Caddy):        docker compose --profile tls up -d"
echo "  OIDC (Pocket ID):   docker compose --profile oidc up -d"
echo "  TURN (coturn):      docker compose --profile turn up -d"

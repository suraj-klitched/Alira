# Alira

Alira is a sovereign, self-hosted, **PWA-first** private messaging, calling, and social space built for small circles, friends, couples, and families.

**Live Showcase:** [suraj-klitched.github.io/Alira](https://suraj-klitched.github.io/Alira/) *(static, cookieless, zero analytics)*

Powered by Node.js, React 19, Socket.IO, SQLite, and optional Docker profiles for automatic HTTPS (`caddy`), identity (`pocket-id`), and WebRTC relay (`coturn`).

---

## Features at a Glance

- **Messaging & Shared Life:** Personal, Group, and multi-channel Circles with swipe-to-reply, polls, scheduled messages, disappearing timers, Saved Messages, Expense Splitter, House Info, and Milestones.
- **Chat Importer:** Bring history over with SHA-256 deduplication from **WhatsApp** (`.zip`/`.txt`), **Telegram** (`.zip`/`result.json`), **Google Chat** (`.zip`/`.json`), and **Discord** (DM/channel `.json`/`.zip`, GDPR exports, or full **Discord Server → Circle** preserving `#channels`, categories, and media).
- **Live & Interactive:** WebRTC audio/video calls (with optional `coturn` relay), Watch Together (YouTube, direct media, Jellyfin/Plex), built-in Arcade games, 1:1 Neon Trace doodles, and Code Emoji.
- **Privacy & OpSec:** Automatic EXIF/GPS metadata stripping on uploads, 1x View-Once, server-side NSFW auto-blur (`models/nsfw.tflite`), Private Vault keyword lock, Screen Shield, and decoy/duress session support.
- **12 Handcrafted Skins:** Spatial UI, Bento Grid, Liquid Glass, Wabi-Sabi, Swiss, Clay, Brutal, Frutiger, Terminal, Synthwave, Nordic, and Stealth.

*(No chat screenshots are published by design — Alira is built around anti-capture and screen-shielding.)*

---

## Architecture Overview

```mermaid
flowchart LR
  U["Browser / PWA"] -->|HTTPS| C["Caddy TLS"]
  C --> A["Alira App<br/>Node.js + React 19"]
  U <-->|WebRTC / TURN| T["coturn Relay"]
  U <-->|OIDC Passkey| P["Pocket ID"]
  A <-->|Backchannel OIDC| P
  A --> D[("SQLite + Media Vault")]
  A --> N["NSFW Worker<br/>nsfw.tflite"]
```

---

## Quick Start (Docker + PWA)

> **Authentication note:** Alira uses OpenID Connect (OIDC) for sign-in. You can use the bundled `pocket-id` service (`--profile oidc`) or connect your own OIDC provider (Pocket ID, Authentik, Keycloak, etc.) via `.env`.

### Linux / macOS / Windows (Git Bash or WSL2)
```bash
git clone https://github.com/suraj-klitched/alira.git alira
cd alira
chmod +x install.sh
./install.sh
```
### Windows Laptop (PowerShell - without Git Bash)
1. Install **Docker Desktop for Windows** (with WSL2 backend enabled).
2. Extract or clone this folder, then open PowerShell inside it:
```powershell
Copy-Item .env.example .env
New-Item -ItemType Directory -Force -Path data\vault | Out-Null
# Generate a random 64-char SESSION_SECRET:
-join ((1..32) | ForEach-Object { "{0:x2}" -f (Get-Random -Maximum 256) })
```
3. In `.env`, paste the generated secret into `SESSION_SECRET=`, and set:
```env
OIDC_ISSUER=http://localhost:1411
OIDC_INTERNAL_URL=http://pocket-id:1411
```
4. Start Alira + bundled Pocket ID:
```powershell
docker compose --profile oidc up -d --build
```
### Configure Bundled Pocket ID (First Run)
1. Open `http://localhost:1411/signup/setup` in your browser and create your admin passkey account (set username to match `ADMIN_USERNAME`, default `admin`).
2. In Pocket ID, go to **OIDC Clients -> Add OIDC Client**, name it `Alira`, and add the exact Callback URL `http://localhost:3100/auth/callback` (including `http://` or `https://`).
3. Under **User Groups / Allowed User Groups**, grant your user/group access to the `Alira` client and save.
4. Copy the **Client ID** and **Client Secret** into `OIDC_CLIENT_ID=` and `OIDC_CLIENT_SECRET=` in `.env`, then restart Alira:
```powershell
docker compose --profile oidc up -d alira
```
5. Open `http://localhost:3100` in your browser, click **Sign in with OIDC**, and install it as a PWA ("Install App" / "Add to Home Screen").

---

## Architecture
- **`alira` (default service):** Node.js 22 backend (`app/server.js`) + Vite/React 19 PWA (`app/src/`), SQLite persistence (`./data/samvaad.db`), media vault (`./data/vault`), Web Push notifications, and server-side TFLite NSFW auto-blur (`app/nsfw-worker.py` + `models/nsfw.tflite`).
- **Optional Compose profiles:**
  - `tls` - `caddy` reverse proxy with automatic HTTPS (`Caddyfile`).
  - `oidc` - `pocket-id` OIDC identity provider.
  - `turn` - `coturn` relay server for WebRTC voice/video calls behind strict NAT.

Example with all profiles enabled:
```bash
docker compose --profile tls --profile oidc --profile turn up -d
```
---

## Environment Variables (`.env`)
| Group | Variable | Default | Purpose |
| --- | --- | --- | --- |
| Core | `PORT` | `3100` | Host port mapped to container port `3100` |
| Core | `APP_URL` | `http://localhost:3100` | Base URL (drives OIDC redirect, WebAuthn RP ID, cookie `Secure` flag) |
| Core | `APP_DOMAIN` | `localhost` | Domain used by Caddy when `--profile tls` is enabled |
| Core | `SESSION_SECRET` | random | Secret for signing sessions |
| Core | `ADMIN_USERNAME` | `admin` | Initial admin username |
| Core | `ADMIN_DEV_KEY` | empty | Optional secondary key for Developer Mode (requires admin + passkey) |
| OIDC | `OIDC_ISSUER` | empty | OIDC provider issuer URL |
| OIDC | `OIDC_CLIENT_ID` | empty | OIDC client ID |
| OIDC | `OIDC_CLIENT_SECRET` | empty | OIDC client secret |
| OIDC | `KAVACH_API_KEY` | empty | Optional API key for external OIDC user-provisioning |
| Calls | `TURN_HOST` | empty | TURN relay hostname |
| Calls | `TURN_SECRET` | empty | Shared secret matching `coturn` |
| Calls | `TURN_TTL_SEC` | `86400` | TURN credential TTL (min `3600`) |
| Calls | `ICE_SERVERS_JSON` | empty | Optional raw JSON override for WebRTC `iceServers` |
| Optional | `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | empty | SMTP settings for invite/notification emails |
| Optional | `NSFW_MODEL_PATH` | `/app/models/nsfw.tflite` | Path to TFLite NSFW classification model |
| Optional | `JELLYFIN_URL` / `JELLYFIN_API_KEY` | empty | Optional Jellyfin integration |
| Optional | `TENOR_API_KEY` / `GIPHY_API_KEY` | empty | Optional GIF search integrations |

---

## Accessing Admin Settings
Admin & Developer Settings are intentionally gated behind your admin account, a hardware passkey/biometric check, and a secondary alphanumeric Developer Key:

1. Sign in with the OIDC account matching `ADMIN_USERNAME` (default: `admin`).
2. Open **Settings → Privacy & Quick Hide** and register **App Lock** (passkey / biometric).
3. Tap the version pill at the bottom of **Settings** (`Alira v3.5.0 · Build #171`) **7 times** (within ~3.5 s between taps).
4. Verify your passkey/biometric and enter `ADMIN_DEV_KEY` — or create one (6+ alphanumeric chars, letters + numbers) if `ADMIN_DEV_KEY` was left empty.

From there you can manage:
- **Overview:** Storage stats (messages, View-Once files, SQLite DB size) and user list.
- **People & Access:** Switch between **Open Registration** (with adjustable user cap) and **Invite Only**, plus generate/revoke invite links.
- **Chats & Media:** Browse/filter media pools and purge rooms or spaces (with confirmation + Dev Key).
- **System & Logs:** Configure **Jellyfin / Emby / Plex**, **Tenor / GIPHY** keys, rotate your Developer Key, send test/disguised push alerts, and review the Security Activity Log.

---

## Security & Privacy Model
- **Sovereign self-hosting:** Your messages, media, and SQLite database stay on your own server (`./data` and `./data/vault`), protected in transit via HTTPS/TLS (`--profile tls`).
- **Trust model:** Messages are stored on your self-hosted server (not zero-knowledge end-to-end encrypted), meaning the server administrator has database and filesystem access. Run Alira on hardware you control and trust.
- **Metadata stripping:** Uploaded JPEGs, PNGs, videos, and audio are automatically stripped of EXIF/GPS/container metadata server-side.
- **Lock down public registration:** Registration starts open up to the configured cap by default. Once your circle has joined, switch registration to **Invite Only** in Admin Settings if your instance is reachable from the public internet.

---

## Push Notifications & External Services

- **Browser Web Push (VAPID):** Alira uses standard Web Push (VAPID) for PWA notifications with zero Google Firebase/FCM code in this repository. Note that your users' browsers deliver Web Push through their built-in vendor push relay (Google push relay on Chrome/Edge, Mozilla Autopush on Firefox, Apple APNs on Safari/iOS).
- **Optional integrations:** Tenor/Giphy GIF search (`TENOR_API_KEY` / `GIPHY_API_KEY`), Jellyfin, RSS news feeds, YouTube Watch Together embeds, and OpenStreetMap location links only contact external services when configured or actively triggered by a user.

---

## Credits & Open-Source Attributions
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the full list of bundled models, fonts, libraries, and container attributions.

---

## License
Licensed under the **GNU General Public License v3.0 (GPL-3.0)** - see [LICENSE](LICENSE).

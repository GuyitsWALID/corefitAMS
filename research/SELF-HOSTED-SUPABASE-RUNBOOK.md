# Core Fit AMS: Step-by-Step Self-Hosted Supabase Deployment Runbook (Option B)

**Architecture:** Option B — Hybrid Split (**Cloudflare Pages** `ADD` PoP for static React/Vite PWA + **Self-Hosted Supabase** in Addis Ababa, Ethiopia)  
**Target Audience:** Builders who have previously used managed BaaS (Supabase Cloud / Firebase) and want a clear, zero-guesswork guide to deploying and operating Core Fit AMS's backend on an Ethiopian Linux VM.  
**Related Report:** [Government-Aligned & Local Deployment Options](DEPLOYMENT-OPTIONS.md)

---

## Before You Start: What You Need

1. **Two Ubuntu 24.04 LTS VMs in Ethiopia** (Ethio Telecom TeleCloud, RedFox, or Safaricom-Wingu in Addis Ababa ICT Park):
   - **Production VM:** 4–8 vCPU, 16 GB RAM, 150 GB NVMe SSD, static public IPv4 (e.g., `196.189.x.x`).
   - **Staging VM:** 4 vCPU, 8 GB RAM, 80 GB SSD, static public IPv4 (rehearse every step here first!).
   - *(Optional Practice Run: You can rehearse this entire runbook on a $5/mo Ubuntu test VPS before provisioning TeleCloud.)*
2. **A Secondary Backup Target in Ethiopia:** A small storage bucket or second VM at a different Ethiopian provider/zone for off-site encrypted backups.
3. **Domain Name on Cloudflare DNS:** e.g., `corefit.et` (we will use `app.corefit.et` for the PWA and `api.corefit.et` for the Ethiopian backend).
4. **External Accounts (Free Tiers Work for Pilot):**
   - **Tailscale** (free personal/team VPN for private admin access to Studio & Postgres).
   - **Resend** (already used by Core Fit AMS for staff-only invitation/auth emails; zero athlete PII).
   - **Google Cloud Console** OAuth Client ID/Secret (if enabling Google staff sign-in).

---

## Step 1: First Login & Server Hardening (15 Minutes)

From your Windows PowerShell terminal, connect to your new Ubuntu server:

```powershell
ssh root@YOUR_SERVER_IP
```

Create a non-root admin user (`corefit`), copy your SSH key, and lock down SSH:

```bash
# 1. Update Ubuntu packages
apt update && apt upgrade -y

# 2. Create a non-root user with sudo privileges
adduser corefit
usermod -aG sudo corefit

# 3. Copy your SSH key to the new user so you can log in without a password
mkdir -p /home/corefit/.ssh
cp ~/.ssh/authorized_keys /home/corefit/.ssh/
chown -R corefit:corefit /home/corefit/.ssh
chmod 700 /home/corefit/.ssh
chmod 600 /home/corefit/.ssh/authorized_keys
```

> **Test in a second terminal window** (`ssh corefit@YOUR_SERVER_IP`) before disabling root/password login!

Once logged in as `corefit`, enable the firewall (`ufw`) so **only** SSH and HTTPS/HTTP are reachable from the internet:

```bash
# Lock down SSH (disable root & password logins)
sudo sed -i 's/^#*PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
sudo sed -i 's/^#*PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh

# Enable UFW firewall (ports 5432 Postgres & 3000 Studio stay completely blocked!)
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp     # SSH
sudo ufw allow 80/tcp     # HTTP (Caddy SSL renewal + redirect to HTTPS)
sudo ufw allow 443/tcp    # HTTPS (Public API gateway)
sudo ufw enable
sudo ufw status
```

---

## Step 2: Install Tailscale for Private Admin Access (5 Minutes)

Instead of exposing Supabase Studio or PostgreSQL to hackers on the public internet, we use **Tailscale** to create a private encrypted tunnel directly between your laptop and the Ethiopian server:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
sudo tailscale up
```

Follow the login link printed in your terminal, and install the Tailscale desktop app on your Windows laptop. Note your server's private Tailscale IP (e.g., `100.64.x.x`) — you will use this to open Supabase Studio and run migrations safely.

---

## Step 3: Install Docker & Pull Official Self-Hosted Supabase (10 Minutes)

Install Docker Engine and Docker Compose on Ubuntu 24.04:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker corefit
newgrp docker

# Verify installation
docker --version
docker compose version
```

Clone Supabase's official Docker deployment files into `/opt/corefit-supabase`:

```bash
sudo mkdir -p /opt/corefit-supabase
sudo chown corefit:corefit /opt/corefit-supabase
cd /opt/corefit-supabase

git clone --depth 1 https://github.com/supabase/supabase.git
cp -rf supabase/docker/* .
cp supabase/docker/.env.example .env
```

---

## Step 4: Configure `.env` for Core Fit AMS Security & Auth Rules

Open `/opt/corefit-supabase/.env` (`nano .env`) and configure these **critical Core Fit AMS settings** (matching `corefitAMS/supabase/config.toml`):

### 4.1 Generate Fresh Cryptographic Secrets
Never keep the example secrets. Generate strong random strings locally on the server:

```bash
openssl rand -base64 32   # Use for POSTGRES_PASSWORD
openssl rand -base64 48   # Use for JWT_SECRET
openssl rand -hex 32      # Use for DELIVERY_WORKER_SECRET (Edge Function cron)
openssl rand -base64 24   # Use for DASHBOARD_PASSWORD (Studio login)
```

Using your new `JWT_SECRET`, generate matching `ANON_KEY` and `SERVICE_ROLE_KEY` JWTs (using Supabase's official key generator script or `node`/`python` with `role: "anon"` and `role: "service_role"`).

### 4.2 Core Fit AMS-Specific `.env` Values

```env
############
# Secrets (REPLACE ALL WITH YOUR GENERATED VALUES)
############
POSTGRES_PASSWORD=<your-32-char-postgres-password>
JWT_SECRET=<your-48-char-jwt-secret>
ANON_KEY=<generated-anon-jwt>
SERVICE_ROLE_KEY=<generated-service-role-jwt>
DASHBOARD_USERNAME=corefit-admin
DASHBOARD_PASSWORD=<your-studio-password>

############
# Database & API Schema Isolation (CRITICAL FOR CORE FIT AMS)
############
# Keep ams_private UNEXPOSED! Only public & graphql_public are exposed to PostgREST.
PGRST_DB_SCHEMAS=public,graphql_public
PGRST_DB_EXTRA_SEARCH_PATH=public,extensions
PGRST_MAX_ROWS=1000
POSTGRES_PORT=5432

############
# URLs (Option B Hybrid Split)
############
SITE_URL=https://app.corefit.et
ADDITIONAL_REDIRECT_URLS=https://app.corefit.et
API_EXTERNAL_URL=https://api.corefit.et
SUPABASE_PUBLIC_URL=https://api.corefit.et

############
# Auth & MFA Rules (Matches PRD P52 / P53)
############
DISABLE_SIGNUP=false
ENABLE_EMAIL_SIGNUP=true
ENABLE_EMAIL_AUTOCONFIRM=false          # Invitations require verified email addresses
ENABLE_ANONYMOUS_USERS=false
ENABLE_PHONE_SIGNUP=false               # SMS sign-in excluded
ENABLE_PHONE_AUTOCONFIRM=false
PASSWORD_MIN_LENGTH=8
JWT_EXPIRY=3600

# Mandatory TOTP Authenticator App Support (System Admins & Programme Leads)
GOTRUE_MFA_TOTP_ENROLL_ENABLED=true
GOTRUE_MFA_TOTP_VERIFY_ENABLED=true
GOTRUE_MFA_PHONE_ENROLL_ENABLED=false
GOTRUE_MFA_PHONE_VERIFY_ENABLED=false

############
# Transactional Email (Resend SMTP — Zero Athlete PII)
############
SMTP_ADMIN_EMAIL=noreply@corefit.et
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASS=<your-resend-api-key>
SMTP_SENDER_NAME=CoreFit AMS

############
# Storage
############
FILE_SIZE_LIMIT=52428800                # 50 MiB limit (matches config.toml)

############
# Core Fit Edge Function Secrets
############
RESEND_API_KEY=<your-resend-api-key>
INVITATION_FROM_EMAIL=CoreFit AMS <noreply@corefit.et>
DELIVERY_WORKER_SECRET=<your-worker-secret>
APP_BASE_URL=https://app.corefit.et
```

### 4.3 Pin PostgreSQL 17 & Bind Admin Ports Privately
In `docker-compose.yml`:
1. Confirm the `db` service image uses **PostgreSQL 17** (`supabase/postgres:17.x`) to match `corefitAMS/supabase/config.toml`.
2. Ensure `studio` and `db` ports are bound to `127.0.0.1` (or your Tailscale IP) — **not** `0.0.0.0` — and Kong's HTTP port (`8000`) is bound to `127.0.0.1:8000:8000` so only Caddy can reach it.
3. Pass the four Core Fit Edge Function env vars (`RESEND_API_KEY`, `INVITATION_FROM_EMAIL`, `DELIVERY_WORKER_SECRET`, `APP_BASE_URL`) into the `functions` (`edge-runtime`) service's `environment:` block.

Start the stack and verify all containers are healthy:

```bash
cd /opt/corefit-supabase
docker compose pull
docker compose up -d
docker compose ps
```

---

## Step 5: Configure DNS & Automatic HTTPS with Caddy (5 Minutes)

### 5.1 Cloudflare DNS Record (Sovereign Direct Path)
In your Cloudflare dashboard for `corefit.et`, create an `A` record:
- **Type:** `A`
- **Name:** `api` (creates `api.corefit.et`)
- **IPv4 address:** `YOUR_ETHIOPIAN_VM_IP`
- **Proxy status:** **DNS Only (Grey Cloud)** ← *Important: ensures API requests & athlete PII flow directly from Addis Ababa phones to your Ethiopian server without passing through Cloudflare's proxy.*

### 5.2 Install Caddy on the Ethiopian VM

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

Replace `/etc/caddy/Caddyfile` with:

```caddyfile
api.corefit.et {
    reverse_proxy 127.0.0.1:8000
}
```

Reload Caddy:

```bash
sudo systemctl reload caddy
```

Within ~15 seconds, Caddy automatically obtains a Let's Encrypt HTTPS certificate. Test it from your laptop:

```powershell
curl https://api.corefit.et/auth/v1/health
```

---

## Step 6: Push Core Fit AMS Migrations & 2 Edge Functions (10 Minutes)

### 6.1 Apply Your 40 PostgreSQL Migrations
From your Windows laptop (connected to **Tailscale** so you can reach Postgres privately on `100.64.x.x`), run your migrations from inside `corefitAMS/`:

```powershell
# Using Supabase CLI pointed directly at your private Tailscale DB URL (never --include-seed in prod!)
npx supabase db push --db-url "postgresql://postgres:YOUR_POSTGRES_PASSWORD@100.64.x.x:5432/postgres"
```

Verify that all 90 private tables exist in `ams_private` and that `ams_private` is **not** accessible via `https://api.corefit.et/rest/v1/`.

### 6.2 Deploy the 2 Edge Functions (`staff-invitations` & `invitation-delivery`)
Copy the two folders from `corefitAMS/supabase/functions/` to the server's `/opt/corefit-supabase/volumes/functions/`:

```powershell
scp -r corefitAMS/supabase/functions/staff-invitations corefit@100.64.x.x:/opt/corefit-supabase/volumes/functions/
scp -r corefitAMS/supabase/functions/invitation-delivery corefit@100.64.x.x:/opt/corefit-supabase/volumes/functions/
```

On the server, restart the Edge Runtime container:

```bash
cd /opt/corefit-supabase
docker compose restart functions
```

### 6.3 Schedule the `invitation-delivery` Worker (Cron)
Because `invitation-delivery` processes queued staff invitations and 3-day reminders, add a simple 2-minute cron job on the server (`crontab -e`):

```cron
*/2 * * * * curl -sS -X POST https://api.corefit.et/functions/v1/invitation-delivery -H "Authorization: Bearer YOUR_DELIVERY_WORKER_SECRET" > /dev/null 2>&1
```

---

## Step 7: Automated Encrypted Backups & Monitoring (15 Minutes)

### 7.1 Nightly Encrypted Database + Storage Backups
Install `age` (modern, simple file encryption) and `rclone` (to sync encrypted backups to your second Ethiopian server/bucket):

```bash
sudo apt install -y age rclone
age-keygen -o /home/corefit/backup-key.txt
# SAVE the public key (age1...) on the server and store the private key safely OFFLINE (password manager)!
```

Create `/opt/corefit-supabase/backup.sh`:

```bash
#!/usr/bin/env bash
set -euo pipefail

DATE=$(date +%Y-%m-%d_%H-%M)
BACKUP_DIR="/var/backups/corefit"
PUBLIC_KEY="age1YOUR_PUBLIC_KEY_HERE"
mkdir -p "$BACKUP_DIR"

# 1. Dump PostgreSQL cleanly
docker exec supabase-db pg_dumpall -U postgres | gzip | age -r "$PUBLIC_KEY" > "$BACKUP_DIR/db_$DATE.sql.gz.age"

# 2. Archive Storage files (athlete photos / active uploads)
tar -czf - -C /opt/corefit-supabase/volumes/storage . | age -r "$PUBLIC_KEY" > "$BACKUP_DIR/storage_$DATE.tar.gz.age"

# 3. Copy encrypted backups to secondary Ethiopian server/bucket
rclone copy "$BACKUP_DIR" ethiopia-backup-remote:corefit-prod-backups/

# 4. Keep last 14 days locally
find "$BACKUP_DIR" -type f -mtime +14 -delete
```

Make it executable and schedule it nightly at 02:00 EAT (`crontab -e`):

```bash
chmod +x /opt/corefit-supabase/backup.sh
# Add to crontab:
# 0 2 * * * /opt/corefit-supabase/backup.sh >> /var/log/corefit-backup.log 2>&1
```

*(For Citywide Phase 2, upgrade `pg_dumpall` to `pgBackRest` continuous WAL archiving for <15-minute Point-in-Time Recovery.)*

### 7.2 Uptime Monitoring (Uptime Kuma)
Run **Uptime Kuma** on your Staging VM (or a small monitor VM) so it alerts you via Email/Telegram if Production goes down:

```bash
docker run -d --restart=always -p 127.0.0.1:3001:3001 -v uptime-kuma:/app/data --name uptime-kuma louislam/uptime-kuma:1
```

Configure monitors for:
1. `https://api.corefit.et/auth/v1/health` (every 60s)
2. `https://app.corefit.et` (every 60s)
3. SSL certificate expiry alert (<14 days)

---

## Step 8: Deploy the React/Vite PWA to Cloudflare Pages (5 Minutes)

1. Go to **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Select the Core Fit AMS repository and configure:
   - **Production branch:** `main`
   - **Root directory:** `corefitAMS/web`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Add **Environment Variables (Production)**:
   - `VITE_SUPABASE_URL` = `https://api.corefit.et`
   - `VITE_SUPABASE_ANON_KEY` = `<your-new-production-anon-key>`
4. Attach custom domain `app.corefit.et`. Cloudflare automatically serves the static PWA from the **Addis Ababa (`ADD`) PoP** with free HTTPS.

---

## Pre-Launch Verification & Routine Maintenance Checklist

### Before Enrolling Your First Live Youth Athlete
- [ ] **TLS & Isolation Check:** Confirm `https://api.corefit.et/auth/v1/health` returns `200 OK` and that ports `5432` (Postgres) and `3000` (Studio) time out from the public internet.
- [ ] **Schema Exposure Check:** Confirm `ams_private` tables are unreachable via PostgREST.
- [ ] **End-to-End Smoke Test:** Log in as System Admin (with TOTP 2FA), invite an Organization Admin (verifying `staff-invitations` + `invitation-delivery` email), enrol a synthetic athlete, upload a photo, finalize an event offline→online, and export a PDF report.
- [ ] **Backup Restore Drill (P49 / P77):** Decrypt last night's `.sql.gz.age` backup on Staging and verify data integrity and deletion replay.

### Ongoing Monthly Maintenance (~30 Minutes/Month)
- **Weekly (2 min):** Check Uptime Kuma dashboard + verify nightly backup logs show fresh timestamps.
- **Monthly (20 min):** Run `sudo apt update && sudo apt upgrade -y` on Staging first, then Production; check disk usage (`df -h`).
- **Quarterly (30 min):** Perform a full encrypted backup restore test on Staging and review Supabase Docker image release notes for security patches.

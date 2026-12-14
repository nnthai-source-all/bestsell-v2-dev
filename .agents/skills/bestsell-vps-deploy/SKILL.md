---
name: bestsell-vps-deploy
description: >-
  Use this skill when deploying BestSell V2 changes to production on bestsell.vn
  (VPS 103.133.225.74), running D1/SQLite migrations, or verifying post-deploy health.
---

# BestSell V2 VPS Deploy Runbook

## Environment
- Production VPS: `root@103.133.225.74` with SSH key `$env:USERPROFILE\.ssh\id_ed25519_thai` (do NOT deploy to legacy `45.13.132.49`).
- App dir: `/home/bestsell/htdocs/bestsell.vn` (owned by user `bestsell`).
- DB path: `/home/bestsell/data/bestsell.sqlite` (WAL mode).
- Backups dir: `/home/bestsell/backups/`.
- PM2 process: `bestsell-v2` (under user `bestsell`).

## Steps
1. **Local pre-check:** Confirm `git status --short` on `D:\VibeCoding\bestsell-v2-dev` and keep unrelated uncommitted changes untouched. Ensure `main` is pushed to `origin/main` after Codex/OWNER approval.
2. **Hot SQLite backup (mandatory before migrations):**
   Pipe a single-quoted here-string via `sed 's/\r$//' | bash -s`:
   - `VACUUM INTO '/home/bestsell/backups/bestsell-pre-<mig>-<ts>.sqlite'` as user `bestsell`, `chmod 640`.
3. **Pull, build, validate, restart (as user `bestsell`):**
   - `git fetch origin main && git merge --ff-only origin/main`
   - `bash scripts/build.sh && node scripts/validate-artifact.mjs`
   - `pm2 restart bestsell-v2`
4. **Verify:**
   - `curl -sS https://bestsell.vn/api/health` returns HTTP `200` with `ok: true`, `d1Bound: true`, `httpsMode: true`.
   - If a migration ran, verify exact column/table via `PRAGMA table_info(...)` (e.g., `tenant_store_settings`).
   - Run a read-only browser smoke check on `https://bestsell.vn/saas-ui/builder.html`, `https://shophongto.bestsell.vn/` (`8` products), and `https://thao-rita.bestsell.vn/` (`5` products) with `0` console/CSP errors.
5. **Close out:** Record `99_owner_decision.md`, archive the topic, and update `_anti-codex/bestsell-v2/STATUS.md` + `_anti-codex/INDEX.md`.

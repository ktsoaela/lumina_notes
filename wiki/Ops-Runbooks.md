# Ops runbooks

## Backup / restore

### SQLite (desktop / local)

App data is one file (`database.sqlite` or `DATABASE_PATH`). Electron desktop
stores it under Electron's per-user `userData` directory (under `%APPDATA%` on
Windows); the first launch migrates a legacy database from beside the bundled
backend executable if one exists. A standalone backend defaults to the
executable's directory, while `DATABASE_PATH` overrides either default.

The packaged desktop app creates a SQLite online backup at startup and every
24 hours in the sibling `backups` directory. It verifies each snapshot and
keeps the latest seven daily backups. On Windows, these are under
`%APPDATA%\lumina-notes\backups`.

**Restore**: stop Lumina Notes, copy the chosen snapshot over `database.sqlite`,
then start the app. Keep an additional copy on another drive or secure cloud
storage to protect against loss of the PC or its disk.

### PostgreSQL (server production)

```bash
pg_dump "$DATABASE_URL" -Fc -f backup.dump
pg_restore -d "$DATABASE_URL" --clean --if-exists backup.dump
```

User-level JSON: in-app **Storage → Backup / Import**.

## Secret rotation

1. Generate a new `JWT_SECRET` (and `DJANGO_SECRET_KEY` if used).
2. Deploy env/secret update; roll pods/process.
3. Existing JWTs become invalid — users re-login (expected).
4. Do not leave placeholder values (`change-me`, `REPLACE_WITH_*`) in any shared env.

## Incident basics

| Symptom | Check |
|--------|--------|
| 503 / failing probes | `GET /health` — DB path writable? disk full? |
| Login storms / 429 | `AUTH_RATE_*`; IP abuse; raise temporarily only if intentional |
| Auth suddenly fails for everyone | JWT_SECRET rotated without warning; clock skew |
| CORS errors | `CORS_ORIGINS` must list real origins (never `*` in prod) |
| Electron blank / won’t start | dialog shows backend path/stderr; rebuild `build:electron:app` |

Escalate: capture `/health` JSON, last 50 log lines, recent deploy/secret change.

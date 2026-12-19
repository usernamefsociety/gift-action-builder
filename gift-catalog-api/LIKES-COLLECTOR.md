# Likes Collector API (initial backend)

This is an isolated addition to the existing Gift Catalog API. It does not change the gift catalog routes.

## Database setup
Run `likes-migration.sql` once in the existing Supabase SQL Editor.

## Endpoints
- `POST /likes/sessions` — authenticated with a Supabase access token; creates a 12-hour session and returns separate one-time ingest and overlay tokens.
- `POST /likes/ingest` — Collector-only; accepts a complete viewer snapshot and optional independent total-like count.
- `GET /likes/sessions/:sessionId/snapshot?token=...` — read-only overlay endpoint. Poll it once every 60 seconds.
- `POST /likes/sessions/:sessionId/stop` — authenticated owner stops the session.

## Snapshot body
```json
{
  "sessionId": "session UUID",
  "viewers": [
    { "id": "TikTok user ID", "name": "Viewer", "avatar": "https://...", "likes": 123 }
  ],
  "totalLikes": 4567
}
```

The Collector must keep collecting and reconciling likes continuously on the PC. The once-per-minute interval applies only to uploading snapshots and refreshing the overlay. Do not calculate totalLikes by summing viewer likes; it is an independent source and may be null until implemented.

## Security
- Ingest and overlay secrets are generated separately and stored only as SHA-256 hashes.
- The ingest token is sent only in the Collector's Authorization header.
- The overlay token is read-only and is used only by the overlay URL.
- The session expires after 12 hours or can be stopped by its owner.
- Browser clients cannot query the Supabase likes tables directly.

This is the server/API foundation. It does not yet connect to TikTok LIVE Studio or implement the Windows Collector.

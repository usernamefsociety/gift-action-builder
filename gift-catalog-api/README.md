# Gift Action Builder — Personal TikTok Gift Catalog API

Node.js API using the tested `@tokioapp/connector` flow. Users authenticate with the existing Supabase Auth account, submit their TikTok username, and the API resolves the current LIVE room, fetches gifts, and stores them under that user's Supabase `user_id`.

## Requirements
- Node.js 24+
- Existing Supabase project used by Gift Action Builder
- Node.js hosting (Render, Railway, Fly.io, or a VPS)

## Database
Run `supabase-migration.sql` once in the existing Supabase SQL Editor. The migration creates per-user catalog tables, enables RLS, and adds an RPC used by the server to replace a catalog atomically.

## Environment variables
Set these in the hosting provider. Never commit the service-role key.

- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_ANON_KEY` — Supabase publishable/anon key
- `SUPABASE_SERVICE_ROLE_KEY` — server-only secret
- `ALLOWED_ORIGINS` — comma-separated exact website origins, without paths
- `MIN_REFRESH_INTERVAL_MS` — optional per-user cooldown; defaults to 60000

## Deploy on Render
Create a Web Service from this repository:
- Root Directory: `gift-catalog-api`
- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`

The repository includes `render.yaml` as a deployment reference. Set the secret environment variables in Render's dashboard.

## API
### `POST /catalog/refresh`
Header: `Authorization: Bearer <Supabase access_token>`

JSON body:
```json
{ "username": "tiktok_username" }
```

The TikTok account must currently be LIVE so the connector can resolve its room and fetch the room gift catalog.

### `GET /catalog`
Uses the same authorization header and returns only the catalog belonging to the authenticated user.

## Security notes
- The API verifies the Supabase access token with Supabase Auth.
- Database writes use the service-role key only on the server.
- RLS permits authenticated users to read only their own rows.
- The server additionally filters every catalog query by the verified user's ID.
- Refresh cooldown is in-memory; a shared limiter is needed if running multiple instances.

## Current scope
This is the backend foundation only. The website UI has not yet been modified to call this API. After deployment, the frontend can add a catalog management screen and switch catalog consumers to the authenticated user's records.

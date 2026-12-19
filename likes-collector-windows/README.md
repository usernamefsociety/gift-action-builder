# GIFTTRIGGER Likes Collector — Windows transport prototype

This is the Windows-side transport layer. It accepts normalized events from a future TikTok LIVE Studio bridge and uploads complete snapshots to the GIFTTRIGGER API once per minute.

## Important status
This prototype does NOT yet patch or attach to TikTok LIVE Studio. It does not invent exact scores from raw LikeMessage deltas. Only events carrying a confirmed `exactLikes` value are added to the leaderboard. The bridge that obtains that value from Studio's user_summary mechanism is a separate next step.

## Requirements
- Windows 10/11
- Node.js 24+
- A Likes Collector session created through `POST /likes/sessions`
- The session's ingest token

## Configure PowerShell
Set the following environment variables in the same PowerShell window:

```powershell
$env:COLLECTOR_PORT = "21215"
$env:LOCAL_BRIDGE_TOKEN = "replace-with-a-long-random-local-secret"
$env:GIFTTRIGGER_API_URL = "https://YOUR-RENDER-SERVICE.onrender.com"
$env:GIFTTRIGGER_SESSION_ID = "YOUR-SESSION-UUID"
$env:GIFTTRIGGER_INGEST_TOKEN = "YOUR-INGEST-TOKEN"
node .\collector.mjs
```

Keep the ingest token private. Never put it in the overlay URL or browser code.

## Local bridge protocol

The future Studio bridge posts JSON to `http://127.0.0.1:21215/event` with header `Authorization: Bearer <LOCAL_BRIDGE_TOKEN>`.

Confirmed user summary event:
```json
{
  "roomId": "room-id",
  "uid": "viewer-id",
  "username": "viewer_handle",
  "nickname": "Viewer",
  "avatar": "https://example.invalid/avatar.jpg",
  "exactLikes": 123
}
```

The `exactLikes` field must be the confirmed per-user `like_count` from Studio's user_summary response. Raw LikeMessage `count` is deliberately ignored as a score.

Independent room-level total:
```json
{ "roomId": "room-id", "totalLikes": 4567 }
```

The total must come from a separately verified room-level source. It is not calculated by summing viewer scores.

## Diagnostics
Open `http://127.0.0.1:21215/health` locally to inspect room ID, number of exact viewers, latest upload and errors.

The Collector listens only on loopback. TikTok LIVE Studio does not need to open this address as a web source; only the bridge running on the same PC sends events to it.

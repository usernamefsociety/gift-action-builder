import http from 'node:http';

const PORT = Number(process.env.COLLECTOR_PORT || 21215);
const LOCAL_BRIDGE_TOKEN = process.env.LOCAL_BRIDGE_TOKEN || '';
const API_BASE_URL = (process.env.GIFTTRIGGER_API_URL || '').replace(/\/$/, '');
const SESSION_ID = process.env.GIFTTRIGGER_SESSION_ID || '';
const INGEST_TOKEN = process.env.GIFTTRIGGER_INGEST_TOKEN || '';
const UPLOAD_INTERVAL_MS = 60_000;

if (!LOCAL_BRIDGE_TOKEN) throw new Error('Set LOCAL_BRIDGE_TOKEN before starting the collector.');
if (!API_BASE_URL || !SESSION_ID || !INGEST_TOKEN) {
  throw new Error('Set GIFTTRIGGER_API_URL, GIFTTRIGGER_SESSION_ID and GIFTTRIGGER_INGEST_TOKEN.');
}

const viewers = new Map();
let roomId = '';
let totalLikes = null;
let lastUploadAt = null;
let lastUploadError = null;

function safeString(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}
function safeCount(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : null;
}
function sendJson(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': 'http://127.0.0.1'
  });
  res.end(JSON.stringify(body));
}

function acceptStudioEvent(event) {
  const incomingRoom = safeString(event.roomId, 128);
  if (incomingRoom && roomId && incomingRoom !== roomId) {
    viewers.clear();
    totalLikes = null;
  }
  if (incomingRoom) roomId = incomingRoom;

  // A LikeMessage count is only a raw event delta. It is NOT an exact user total.
  // Only user_summary's confirmed like_count (forwarded as exactLikes) updates the score.
  const id = safeString(event.uid || event.userId, 128);
  const exactLikes = safeCount(event.exactLikes);
  if (id && exactLikes !== null) {
    const previous = viewers.get(id);
    if (!previous || exactLikes >= previous.likes) {
      viewers.set(id, {
        id,
        name: safeString(event.nickname || event.username || previous?.name || 'Зритель', 80),
        avatar: safeString(event.avatar || previous?.avatar || '', 1000) || null,
        likes: exactLikes
      });
    }
  }

  // Global likes must come from a separate room-level source.
  const globalValue = safeCount(event.totalLikes);
  if (globalValue !== null) totalLikes = globalValue;
}

async function uploadSnapshot() {
  const body = {
    sessionId: SESSION_ID,
    viewers: [...viewers.values()].sort((a, b) => b.likes - a.likes),
    totalLikes
  };
  try {
    const response = await fetch(API_BASE_URL + '/likes/ingest', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + INGEST_TOKEN,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'HTTP ' + response.status);
    lastUploadAt = new Date().toISOString();
    lastUploadError = null;
    console.log('[upload] OK; exact viewers:', result.viewers, 'total likes:', result.totalLikes);
  } catch (error) {
    lastUploadError = error.message;
    console.error('[upload] Failed:', error.message);
  }
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(res, 200, {
      ok: true,
      roomId,
      exactViewers: viewers.size,
      totalLikes,
      lastUploadAt,
      lastUploadError
    });
  }
  if (req.method !== 'POST' || req.url !== '/event') {
    return sendJson(res, 404, { error: 'Not found' });
  }
  if (req.headers.authorization !== 'Bearer ' + LOCAL_BRIDGE_TOKEN) {
    return sendJson(res, 401, { error: 'Unauthorized local bridge' });
  }

  let raw = '';
  req.setEncoding('utf8');
  req.on('data', chunk => {
    raw += chunk;
    if (raw.length > 64 * 1024) {
      sendJson(res, 413, { error: 'Event too large' });
      req.destroy();
    }
  });
  req.on('end', () => {
    try {
      const event = JSON.parse(raw);
      acceptStudioEvent(event);
      sendJson(res, 200, { ok: true, exactViewers: viewers.size, totalLikes });
    } catch {
      sendJson(res, 400, { error: 'Invalid JSON event' });
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('GIFTTRIGGER Likes Collector listening on http://127.0.0.1:' + PORT);
  console.log('This local endpoint is for the Studio bridge only; LIVE Studio does not open this URL as a web source.');
});
setInterval(uploadSnapshot, UPLOAD_INTERVAL_MS);

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));

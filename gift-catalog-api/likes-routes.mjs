import { createHash, randomBytes, randomUUID } from 'node:crypto';

const SESSION_TTL_HOURS = 12;
const MAX_VIEWERS = 2000;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function bearerToken(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

function cleanText(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

export function registerLikesRoutes(app, { anon, admin }) {
  // Create one stream session. The two secrets are returned only once:
  // ingestToken is for the desktop Collector; overlayToken is read-only.
  app.post('/likes/sessions', async (req, res) => {
    const accessToken = bearerToken(req);
    if (!accessToken) return res.status(401).json({ error: 'Требуется авторизация.' });

    const { data, error } = await anon.auth.getUser(accessToken);
    if (error || !data?.user) return res.status(401).json({ error: 'Недействительная сессия пользователя.' });

    const sessionId = randomUUID();
    const ingestToken = randomBytes(32).toString('base64url');
    const overlayToken = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000).toISOString();

    const { error: insertError } = await admin.from('likes_sessions').insert({
      id: sessionId,
      user_id: data.user.id,
      ingest_token_hash: sha256(ingestToken),
      overlay_token_hash: sha256(overlayToken),
      expires_at: expiresAt
    });

    if (insertError) {
      console.error('Likes session creation failed:', insertError);
      return res.status(500).json({ error: 'Не удалось создать сессию лайков.' });
    }

    return res.status(201).json({
      sessionId,
      ingestToken,
      overlayToken,
      expiresAt,
      pollIntervalMs: 60_000
    });
  });

  // Collector sends a complete snapshot once per minute. Never send its secret
  // to the browser overlay.
  app.post('/likes/ingest', async (req, res) => {
    const token = bearerToken(req);
    const sessionId = cleanText(req.body?.sessionId, 64);
    const viewers = req.body?.viewers;
    const totalLikes = req.body?.totalLikes;

    if (!token || !sessionId) return res.status(401).json({ error: 'Не хватает токена или ID сессии.' });
    if (!Array.isArray(viewers) || viewers.length > MAX_VIEWERS) {
      return res.status(400).json({ error: 'Некорректный список зрителей.' });
    }
    if (totalLikes !== null && totalLikes !== undefined && !validCount(totalLikes)) {
      return res.status(400).json({ error: 'Некорректный общий счётчик лайков.' });
    }

    const normalized = [];
    const seen = new Set();
    for (const viewer of viewers) {
      const id = cleanText(viewer?.id, 128);
      const likes = viewer?.likes;
      if (!id || !validCount(likes) || seen.has(id)) continue;
      seen.add(id);
      normalized.push({
        id,
        name: cleanText(viewer?.name, 80) || 'Зритель',
        avatar: cleanText(viewer?.avatar, 1000) || null,
        likes
      });
    }

    const { data: session, error: sessionError } = await admin
      .from('likes_sessions')
      .select('id, expires_at, active')
      .eq('id', sessionId)
      .eq('ingest_token_hash', sha256(token))
      .maybeSingle();

    if (sessionError || !session || !session.active || new Date(session.expires_at).getTime() <= Date.now()) {
      return res.status(401).json({ error: 'Сессия лайков недействительна или истекла.' });
    }

    const { error: saveError } = await admin.rpc('replace_likes_snapshot', {
      p_session_id: sessionId,
      p_total_likes: totalLikes ?? null,
      p_viewers: normalized
    });

    if (saveError) {
      console.error('Likes snapshot save failed:', saveError);
      return res.status(500).json({ error: 'Не удалось сохранить снимок лайков.' });
    }

    return res.json({
      ok: true,
      viewers: normalized.length,
      totalLikes: totalLikes ?? null,
      receivedAt: new Date().toISOString()
    });
  });

  // Public read-only endpoint for the overlay. Its token cannot ingest data
  // or create sessions.
  app.get('/likes/sessions/:sessionId/snapshot', async (req, res) => {
    const sessionId = cleanText(req.params.sessionId, 64);
    const token = cleanText(req.query.token, 128);
    if (!sessionId || !token) return res.status(401).json({ error: 'Не хватает ключа оверлея.' });

    const { data: session, error: sessionError } = await admin
      .from('likes_sessions')
      .select('id, expires_at, active, total_likes, snapshot_at')
      .eq('id', sessionId)
      .eq('overlay_token_hash', sha256(token))
      .maybeSingle();

    if (sessionError || !session || !session.active || new Date(session.expires_at).getTime() <= Date.now()) {
      return res.status(404).json({ error: 'Сессия не найдена или истекла.' });
    }

    const { data: viewers, error: viewersError } = await admin
      .from('likes_viewers')
      .select('viewer_id,name,avatar_url,likes')
      .eq('session_id', sessionId)
      .order('likes', { ascending: false })
      .limit(MAX_VIEWERS);

    if (viewersError) return res.status(500).json({ error: 'Не удалось получить рейтинг.' });

    res.set('Cache-Control', 'no-store');
    return res.json({
      sessionId,
      totalLikes: session.total_likes,
      snapshotAt: session.snapshot_at,
      viewers: (viewers || []).map(viewer => ({
        id: viewer.viewer_id,
        name: viewer.name,
        avatar: viewer.avatar_url,
        likes: viewer.likes
      }))
    });
  });

  app.post('/likes/sessions/:sessionId/stop', async (req, res) => {
    const accessToken = bearerToken(req);
    if (!accessToken) return res.status(401).json({ error: 'Требуется авторизация.' });
    const { data, error } = await anon.auth.getUser(accessToken);
    if (error || !data?.user) return res.status(401).json({ error: 'Недействительная сессия пользователя.' });

    const { error: stopError, count } = await admin
      .from('likes_sessions')
      .update({ active: false, stopped_at: new Date().toISOString() }, { count: 'exact' })
      .eq('id', cleanText(req.params.sessionId, 64))
      .eq('user_id', data.user.id)
      .eq('active', true);

    if (stopError) return res.status(500).json({ error: 'Не удалось остановить сессию.' });
    if (!count) return res.status(404).json({ error: 'Активная сессия не найдена.' });
    return res.json({ ok: true });
  });
}

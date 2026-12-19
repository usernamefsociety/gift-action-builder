import express from 'express';
import cors from 'cors';
import { createClient } from '@supabase/supabase-js';
import { TikTokLiveConnection } from '@tokioapp/connector';
import { registerLikesRoutes } from './likes-routes.mjs';

const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
for (const key of required) {
  if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);
}

const supabaseUrl = process.env.SUPABASE_URL;
const anon = createClient(supabaseUrl, process.env.SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const app = express();
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(value => value.trim())
  .filter(Boolean);

app.use(cors({
  origin(origin, callback) {
    // Requests without Origin (health checks/server-to-server) are allowed.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origin is not allowed by CORS'));
  },
  credentials: false
}));
app.use(express.json({ limit: '4mb' }));

registerLikesRoutes(app, { anon, admin });

const port = Number(process.env.PORT || 3000);
const lastRequestByUser = new Map();
const MIN_REFRESH_INTERVAL_MS = Number(process.env.MIN_REFRESH_INTERVAL_MS || 60_000);

function normalizeUsername(value) {
  return String(value || '').trim().replace(/^@/, '');
}

function imageUrl(image) {
  if (!image) return null;
  if (Array.isArray(image.urlList) && image.urlList.length) return image.urlList[0];
  if (Array.isArray(image.url_list) && image.url_list.length) return image.url_list[0];
  if (typeof image.uri === 'string' && image.uri) return image.uri;
  if (typeof image === 'string') return image;
  return null;
}

async function getUser(req) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  if (!token) return null;
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) return null;
  return data.user;
}

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'gift-catalog-api' });
});

app.post('/catalog/refresh', async (req, res) => {
  const user = await getUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Требуется авторизация. Войдите в аккаунт Gift Action Builder.' });
  }

  const username = normalizeUsername(req.body?.username);
  if (!/^[a-zA-Z0-9._]{2,24}$/.test(username)) {
    return res.status(400).json({ error: 'Укажи корректный ник TikTok без @.' });
  }

  const last = lastRequestByUser.get(user.id) || 0;
  const waitMs = MIN_REFRESH_INTERVAL_MS - (Date.now() - last);
  if (waitMs > 0) {
    return res.status(429).json({
      error: `Каталог недавно обновлялся. Повтори через ${Math.ceil(waitMs / 1000)} сек.`
    });
  }
  lastRequestByUser.set(user.id, Date.now());

  const connection = new TikTokLiveConnection(username, {
    reconnect: false,
    requestTimeoutMs: 20_000
  });

  try {
    const state = await connection.connect();
    const roomId = String(state?.roomId || connection.roomId || '');
    if (!roomId) {
      throw new Error('TikTok не вернул LIVE room ID. Убедись, что аккаунт сейчас в эфире.');
    }

    const result = await connection.fetchGifts();
    const sourceGifts = Array.isArray(result?.gifts) ? result.gifts : [];
    if (!sourceGifts.length) throw new Error('TikTok вернул пустой каталог подарков.');

    const gifts = sourceGifts.map(gift => ({
      giftId: gift.id == null ? null : String(gift.id),
      name: String(gift.name ?? ''),
      diamondCount: gift.diamondCount ?? gift.diamond_count ?? null,
      imageUrl: imageUrl(gift.image),
      raw: gift
    }));

    const { error: saveError } = await admin.rpc('replace_tiktok_gift_catalog', {
      p_user_id: user.id,
      p_username: username,
      p_room_id: roomId,
      p_source: String(result?.source ?? 'unknown'),
      p_gifts: gifts
    });
    if (saveError) {
      throw new Error(`Каталог получен, но не сохранён в Supabase: ${saveError.message}`);
    }

    return res.json({
      ok: true,
      username,
      roomId,
      source: result?.source ?? 'unknown',
      count: gifts.length,
      fetchedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Catalog refresh failed:', error);
    return res.status(502).json({
      error: error?.message || 'Не удалось получить каталог TikTok.'
    });
  } finally {
    await connection.disconnect().catch(() => {});
  }
});

app.get('/catalog', async (req, res) => {
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Требуется авторизация.' });

  const { data: catalog, error: catalogError } = await admin
    .from('tiktok_gift_catalogs')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle();

  if (catalogError) return res.status(500).json({ error: catalogError.message });
  if (!catalog) return res.json({ catalog: null, gifts: [] });

  const { data: gifts, error: giftsError } = await admin
    .from('tiktok_gifts')
    .select('gift_id,name,diamond_count,image_url,raw')
    .eq('user_id', user.id)
    .order('diamond_count', { ascending: true, nullsFirst: false });

  if (giftsError) return res.status(500).json({ error: giftsError.message });
  return res.json({ catalog, gifts: gifts || [] });
});

app.listen(port, () => {
  console.log(`Gift catalog API listening on port ${port}`);
});

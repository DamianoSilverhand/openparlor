require('./check-node');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Rooms, GAMES, gameProblems } = require('./rooms');
const { config, publicConfig } = require('./config');
const profiles = require('./profiles');
const content = require('./content');
const history = require('./history');
const records = require('./records');
const { getDb, closeDb } = require('./db');
const minigames = require('./sdk/minigames');
const { loadTls } = require('./tls');
const precache = require('./precache');
const { startBackups } = require('./backup');

const PORT = Number(process.env.PORT) || 3100;
const tls = loadTls();
const SCHEME = tls ? 'https' : 'http';
const PUBLIC = path.join(__dirname, '..', 'public');
const rooms = new Rooms();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) out.push(i.address);
  }
  // Home networks first.
  return out.sort((a, b) => Number(/^(192\.168|10\.)/.test(b)) - Number(/^(192\.168|10\.)/.test(a)));
}

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 32768) {
        req.destroy();
        resolve(null); // too big: the caller drops the request
      }
    });
    req.on('error', () => resolve(null));
    req.on('end', () => {
      try {
        resolve(JSON.parse(raw || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

// Each game's screens are served from its own public/ folder at /games/<id>/..., and nothing else in the game folder
// is reachable. Games are trusted code (see docs/GAME-SDK.md), but their server.js is still not served.
function serveGameAsset(req, res, pathname) {
  const m = pathname.match(/^\/games\/([a-z][a-z0-9-]*)\/(.+)$/);
  const game = m && GAMES[m[1]];
  let rel;
  try {
    rel = m && decodeURIComponent(m[2]);
  } catch {
    return json(res, 400, { error: 'bad request' });
  }
  if (!game || rel.includes('\0')) return json(res, 404, { error: 'not found' });
  const file = path.join(game.publicDir, rel);
  const inside = path.relative(game.publicDir, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return json(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

// A mini-game's folder is served at /mini/<id>/, for the same reason as game assets.
function serveMiniAsset(req, res, pathname) {
  const m = pathname.match(/^\/mini\/([a-z][a-z0-9-]*)\/(.+)$/);
  const mg = m && minigames.byId[m[1]];
  let rel;
  try {
    rel = m && decodeURIComponent(m[2]);
  } catch {
    return json(res, 400, { error: 'bad request' });
  }
  if (!mg || rel.includes('\0')) return json(res, 404, { error: 'not found' });
  const file = path.join(mg.dir, rel);
  const inside = path.relative(mg.dir, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return json(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return json(res, 400, { error: 'bad request' });
  }
  if (rel.includes('\0')) return json(res, 400, { error: 'bad request' });
  let file = path.normalize(path.join(PUBLIC, rel));
  const inside = path.relative(PUBLIC, file);
  if (inside.startsWith('..') || path.isAbsolute(inside)) return json(res, 403, { error: 'forbidden' });
  try {
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  } catch {
    return json(res, 404, { error: 'not found' });
  }
  fs.readFile(file, (err, data) => {
    if (err) return json(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

// Headers for every response. The CSP keeps scripts and connections on this server; the pages use no external assets.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};

// Simple per-address limit for creating rooms: 20 per minute.
const roomHits = new Map();
function roomRateOk(ip) {
  const now = Date.now();
  const hits = (roomHits.get(ip) || []).filter((t) => now - t < 60000);
  if (hits.length >= 20) return false;
  hits.push(now);
  roomHits.set(ip, hits);
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [ip, hits] of roomHits) if (!hits.some((t) => now - t < 60000)) roomHits.delete(ip);
}, 60000).unref();

// A finished game for the scores page: the name of the game and what was chosen (the quiz topic), instead of ids. A game
// that is no longer installed keeps its id.
function named({ settings, ...g }) {
  const def = GAMES[g.game];
  let detail = '';
  try {
    if (def && typeof def.summary === 'function') detail = String(def.summary(settings) || '').slice(0, 60);
  } catch (err) {
    console.error(`[games] ${g.game}: summary() failed: ${err.message}`);
  }
  return { ...g, gameName: def ? def.name : g.game, detail };
}

async function handleRequest(req, res) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  let url;
  try {
    url = new URL(req.url, 'http://x');
  } catch {
    return json(res, 400, { error: 'bad request' });
  }
  const { pathname } = url;

  // The web app manifest follows the configured brand name, so an installed icon carries your own name.
  if (pathname === '/manifest.webmanifest') {
    const name = config.brand.name;
    res.writeHead(200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' });
    return res.end(JSON.stringify({
      name,
      short_name: name.length > 12 ? name.slice(0, 12).trim() : name,
      description: config.brand.tagline || 'Party games on a big screen and your phones.',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      orientation: 'any',
      background_color: '#f3eadb',
      theme_color: '#f3eadb',
      icons: [
        { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        { src: '/icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      ],
      shortcuts: [
        { name: 'Join a room', url: '/play', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        { name: 'Practice on your own', url: '/solo', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      ],
    }));
  }
  // What the service worker stores for offline use, and a version that changes when any of it does.
  if (pathname === '/api/precache') return json(res, 200, precache.build());
  if (pathname === '/api/config') return json(res, 200, publicConfig());
  // The mini-games Solo Practice offers (the same ones the Mini-Games game uses).
  if (pathname === '/api/minigames') return json(res, 200, { minigames: minigames.list.map((m) => ({ id: m.id, name: m.name, desc: m.desc, duration: m.duration, url: m.url })) });
  if (pathname === '/api/info') {
    const ips = lanAddresses();
    return json(res, 200, { ips, port: PORT, base: `${SCHEME}://${ips[0] || 'localhost'}:${PORT}`, secure: !!tls });
  }
  if (pathname === '/api/room' && req.method === 'POST') {
    if (!roomRateOk(req.socket.remoteAddress)) return json(res, 429, { error: 'Too many rooms created. Wait a minute and try again.' });
    const room = rooms.create();
    return room ? json(res, 200, { code: room.code }) : json(res, 503, { error: 'This server is full of rooms right now. Try again later.' });
  }
  if (pathname === '/api/room' && req.method === 'GET') {
    const room = rooms.get(url.searchParams.get('code'));
    return json(res, 200, { exists: !!room });
  }
  // Group records are about the group, not people, so they stay available when profiles are off.
  if (pathname === '/api/records' && req.method === 'GET') return json(res, 200, { records: records.all() });

  // ---- scores, history and one person's data. All of these are off when profiles are off. ----
  if (pathname.startsWith('/api/leaderboard') || pathname === '/api/history' || /^\/api\/profiles\/[^/]+/.test(pathname) || pathname === '/api/profiles/import') {
    if (!config.profiles.enabled) return json(res, 404, { error: 'profiles are turned off' });
    if (pathname === '/api/leaderboard' && req.method === 'GET') {
      const game = url.searchParams.get('game');
      if (!profiles.isGameId(game)) return json(res, 400, { error: 'unknown game' });
      return json(res, 200, { game, entries: profiles.leaderboard(game, url.searchParams.get('limit')) });
    }
    if (pathname === '/api/history' && req.method === 'GET') return json(res, 200, { games: history.recent(url.searchParams.get('limit')).map(named) });
    if (pathname === '/api/profiles/import' && req.method === 'POST') {
      const body = await readBody(req);
      if (body === null) return;
      const out = profiles.importProfile(body);
      return out.error ? json(res, 400, out) : json(res, 200, out);
    }
    const m = pathname.match(/^\/api\/profiles\/(p_[0-9a-f]{8})(?:\/(export|history|pin|unlock))?$/);
    if (m) {
      const [, id, what] = m;
      if (!profiles.get(id)) return json(res, 404, { error: 'profile not found' });
      // Changing, exporting or deleting a profile needs one of its keys, sent in the X-Profile-Key header.
      const key = req.headers['x-profile-key'];
      const mine = profiles.owns(id, key);
      if (req.method === 'GET' && what === 'export') {
        if (!mine) return json(res, 403, { error: 'This profile belongs to another device.' });
        res.setHeader('Content-Disposition', `attachment; filename="openparlor-${id}.json"`);
        return json(res, 200, profiles.exportProfile(id, key));
      }
      if (req.method === 'GET' && what === 'history') return json(res, 200, { games: history.forProfile(id, url.searchParams.get('limit')).map(named) });
      if (req.method === 'DELETE' && !what) {
        if (!mine) return json(res, 403, { error: 'This profile belongs to another device.' });
        return json(res, 200, { deleted: profiles.remove(id) });
      }
      if (req.method === 'POST' && what === 'pin') {
        const body = await readBody(req);
        if (body === null) return;
        const out = profiles.setPin(id, key, body.pin === null ? null : body.pin);
        return json(res, out.status || 200, out);
      }
      if (req.method === 'POST' && what === 'unlock') {
        const body = await readBody(req);
        if (body === null) return;
        const out = profiles.unlock(id, body.pin);
        return json(res, out.status || 200, out);
      }
    }
  }
  if (pathname === '/api/profiles' && req.method === 'GET') {
    if (!config.profiles.enabled) return json(res, 404, { error: 'profiles are turned off' });
    return json(res, 200, { profiles: profiles.list() });
  }
  if (pathname === '/api/profiles' && req.method === 'POST') {
    if (!config.profiles.enabled) return json(res, 404, { error: 'profiles are turned off' });
    const body = await readBody(req);
    if (body === null) return;
    const out = profiles.save({ ...body, key: req.headers['x-profile-key'] || body.key });
    return json(res, out.status || 200, out);
  }
  if (pathname === '/api/profiles/record' && req.method === 'POST') {
    if (!config.profiles.enabled) return json(res, 404, { error: 'profiles are turned off' });
    const body = await readBody(req);
    if (body === null) return;
    if (!profiles.get(body.id)) return json(res, 404, { error: 'profile not found' });
    if (!profiles.owns(body.id, req.headers['x-profile-key'] || body.key)) return json(res, 403, { error: 'This profile belongs to another device.' });
    const resObj = profiles.record(body.id, body.gameId, body.score, body.streak, 'solo', { runId: body.runId, playedAt: body.playedAt });
    return resObj ? json(res, 200, resObj) : json(res, 400, { error: 'unknown game' });
  }
  // Word Builder and Word Match read their word lists here: the core files plus anything in content/packs/.
  if (pathname === '/api/content/scramble' && req.method === 'GET') return json(res, 200, content.scramble);
  if (pathname === '/api/content/literacy' && req.method === 'GET') return json(res, 200, content.literacy);
  if (pathname === '/qr') {
    const text = (url.searchParams.get('text') || '').slice(0, 300);
    try {
      const svg = await QRCode.toString(text, { type: 'svg', margin: 1, color: { dark: '#1d1a17', light: '#fffbf2' } });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-cache' });
      return res.end(svg);
    } catch {
      return json(res, 400, { error: 'bad qr' });
    }
  }
  if (pathname.startsWith('/games/')) return serveGameAsset(req, res, pathname);
  if (pathname.startsWith('/mini/')) return serveMiniAsset(req, res, pathname);
  serveStatic(req, res, pathname);
}

const onRequest = (req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error('[http] error handling', req.method, req.url, err);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
    else res.end();
  });
};
const server = tls ? https.createServer({ cert: tls.cert, key: tls.key }, onRequest) : http.createServer(onRequest);

// ---- WebSockets ------------------------------------------------------------
// Messages are small (a stroke segment is the biggest), so 64 KB is generous. Larger ones close the connection.
const MAX_MESSAGE = 64 * 1024;
const MAX_CONNECTIONS = config.limits.maxConnections;
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_MESSAGE });

wss.on('connection', (ws) => {
  if (wss.clients.size > MAX_CONNECTIONS) return ws.close(1013, 'server busy');
  const ctx = { room: null, pid: null, tv: false };
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));
  // Without an error listener, an oversized or malformed frame would be an uncaught exception.
  ws.on('error', () => {});

  // Per-connection rate limit (token bucket): 60 messages a second on average, bursts up to 200.
  let tokens = 200;
  let last = Date.now();
  let dropped = 0;

  const fail = (code, message) => ws.send(JSON.stringify({ t: 'error', code, message }));

  ws.on('message', (raw) => {
    const now = Date.now();
    tokens = Math.min(200, tokens + ((now - last) / 1000) * 60);
    last = now;
    if (tokens < 1) {
      if (++dropped > 200) ws.close(1008, 'too many messages');
      return;
    }
    tokens -= 1;
    dropped = 0;
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.t !== 'string') return;
    if (msg.t === 'ping') return ws.send('{"t":"pong"}'); // the browsers' heartbeat
    try {
      onMessage(msg);
    } catch (err) {
      console.error('[ws] error handling message:', err);
    }
  });

  function onMessage(msg) {
    if (msg.t === 'tv') {
      const room = rooms.get(msg.room);
      if (!room) return fail('noroom', 'That room has gone. Start a new one.');
      ctx.room = room;
      ctx.tv = true;
      room.attachTv(ws);
      return;
    }

    if (msg.t === 'join') {
      const room = rooms.get(msg.room);
      if (!room) return fail('noroom', 'No room with that code. Check the TV and try again.');
      // A profile is used only by a device that holds its key; anyone else plays as a guest (nothing saved to it).
      const profileId = config.profiles.enabled && profiles.owns(msg.profileId, msg.profileKey) ? msg.profileId : null;
      let p = room.byToken(msg.token);
      // The owner of a profile already in the room (a new phone, or a phone that lost its saved seat) takes that seat
      // back instead of joining a second time as "Name 2". The old phone is told and stops.
      const seat = !p && profileId ? room.byProfile(profileId) : null;
      if (seat) {
        room.send(seat.ws, { t: 'moved' });
        if (seat.ws) seat.ws.close();
        seat.ws = null;
        seat.token = crypto.randomBytes(12).toString('hex');
        p = seat;
      }
      if (p) {
        if (p.ws && p.ws !== ws) p.ws.close();
        p.ws = ws;
        p.connected = true;
      } else {
        // Someone who asks to watch, arrives while a game that cannot take newcomers is on, or finds every seat taken, joins
        // the audience: they can react and vote, and they get a seat again when the game ends.
        const chose = msg.audience === true;
        const midGame = !!(room.game || room.briefing) && !room.def().lateJoin;
        const full = config.limits.maxPlayers > 0 && room.players.size >= config.limits.maxPlayers;
        p = room.addPlayer(msg.name, msg.avatar, ws, profileId, msg.level, { audience: chose || midGame || full, auto: !chose });
      }
      ctx.room = room;
      ctx.pid = p.id;
      ws.send(JSON.stringify({ t: 'welcome', id: p.id, token: p.token, code: room.code, name: p.name, avatar: p.avatar, audience: !!p.audience }));
      room.playerChanged();
      return;
    }

    if (ctx.room && ctx.pid) ctx.room.handle(ctx.pid, msg);
  }

  ws.on('close', () => {
    const room = ctx.room;
    if (!room) return;
    if (ctx.tv) {
      room.tvs.delete(ws);
      return;
    }
    const p = room.participant(ctx.pid);
    if (p && p.ws === ws) {
      p.ws = null;
      p.connected = false;
      p.leftAt = Date.now();
      room.playerChanged();
    }
  });
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25000).unref();

// Open the database now, so a problem shows up at start-up with a clear message instead of in the middle of a game.
try {
  getDb();
  startBackups();
} catch (err) {
  console.error(`\nCould not open the database in ${config.dataDir}:\n  ${err.message}\n`);
  process.exit(1);
}

// A bug should be logged, not end everyone's game night.
process.on('uncaughtException', (err) => console.error('[process] uncaught exception:', err));
process.on('unhandledRejection', (err) => console.error('[process] unhandled rejection:', err));

function shutdown(signal) {
  console.log(`\n${signal} received, shutting down.`);
  for (const ws of wss.clients) ws.close(1001, 'server stopping');
  server.close(() => {
    closeDb();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, '0.0.0.0', () => {
  const ips = lanAddresses();
  console.log(`\n${config.brand.name} is running.\n`);
  console.log(`  On this computer:  ${SCHEME}://localhost:${PORT}`);
  for (const ip of ips) console.log(`  On your network:   ${SCHEME}://${ip}:${PORT}`);
  console.log('\nOpen the network address on the TV, then scan the QR code with phones.\n');
  if (minigames.problems.length) console.log(`Some mini-games could not be loaded (${minigames.problems.length}); see the messages above.\n`);
  if (gameProblems.length) console.log(`Some games could not be loaded (${gameProblems.length}); see the messages above.\n`);
  if (content.problems.length) console.log(`Some content packs have problems (${content.problems.length}); run "npm run validate" for details.\n`);
});

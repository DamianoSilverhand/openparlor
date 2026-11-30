// A profile belongs to the devices that hold one of its keys: nobody can play as, change, export or delete someone
// else's profile by picking it from a list or typing its name.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startServer, createRoom, connect, sleep } = require('../test-support/helpers');

const call = (s, p, { method = 'POST', body, key } = {}) =>
  fetch(`${s.base}${p}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Profile-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

test('a name that is already a profile cannot be taken by typing it', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const mum = await call(s, '/api/profiles', { body: { name: 'Mum', avatar: 2 } });
  assert.ok(mum.key);
  const other = await call(s, '/api/profiles', { body: { name: 'mum', avatar: 5 } });
  assert.equal(other.status, 409);
  assert.equal(other.error, 'taken');
  assert.equal(other.hasPin, false);
  assert.equal(other.key, undefined);
  assert.equal(other.profile, undefined);
  // The owner typing their own name on their own device is fine.
  const again = await call(s, '/api/profiles', { body: { name: 'Mum' }, key: mum.key });
  assert.equal(again.profile.id, mum.profile.id);
  // Renaming someone else's profile, or saving scores to it, needs its key.
  assert.equal((await call(s, '/api/profiles', { body: { id: mum.profile.id, name: 'Hacked' } })).status, 403);
  assert.equal((await call(s, '/api/profiles/record', { body: { id: mum.profile.id, gameId: 'math', score: 99999 } })).status, 403);
  assert.equal((await call(s, '/api/profiles/record', { body: { id: mum.profile.id, gameId: 'math', score: 10 }, key: mum.key })).status, 200);
});

test('a PIN unlocks your profile on another device, and guessing is slowed down', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const gran = await call(s, '/api/profiles', { body: { name: 'Gran' } });
  const id = gran.profile.id;
  assert.equal((await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '1234' } })).status, 403, 'no PIN set yet');
  assert.equal((await call(s, `/api/profiles/${id}/pin`, { body: { pin: '2468' } })).status, 403, 'only the owner sets the PIN');
  assert.equal((await call(s, `/api/profiles/${id}/pin`, { body: { pin: '12' }, key: gran.key })).status, 400, 'too short');
  assert.equal((await call(s, `/api/profiles/${id}/pin`, { body: { pin: '2468' }, key: gran.key })).profile.hasPin, true);
  const taken = await call(s, '/api/profiles', { body: { name: 'Gran' } });
  assert.equal(taken.hasPin, true, 'the new device is told it can use a PIN');
  assert.equal((await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '0000' } })).status, 403);
  const tablet = await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '2468' } });
  assert.equal(tablet.profile.id, id);
  assert.notEqual(tablet.key, gran.key, 'each device gets its own key');
  assert.equal((await call(s, `/api/profiles/${id}/export`, { method: 'GET', key: gran.key })).status, 200, 'the first phone still works');
  assert.equal((await call(s, `/api/profiles/${id}/export`, { method: 'GET', key: tablet.key })).status, 200);
  // Five wrong PINs lock it for a while, even for the right PIN.
  for (let i = 0; i < 4; i++) assert.equal((await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '1111' } })).status, 403);
  assert.equal((await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '1111' } })).status, 429);
  assert.equal((await call(s, `/api/profiles/${id}/unlock`, { body: { pin: '2468' } })).status, 429);
});

test('an export file only merges into its own profile', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const kid = await call(s, '/api/profiles', { body: { name: 'Kid' } });
  await call(s, '/api/profiles/record', { body: { id: kid.profile.id, gameId: 'math', score: 50 }, key: kid.key });
  // A forged file that names Kid's id but has no key becomes a separate profile.
  const forged = { format: 'openparlor-profile', version: 1, profile: { id: kid.profile.id, name: 'Kid' }, stats: [{ game_id: 'math', best: 99999 }], scores: [] };
  const out = await call(s, '/api/profiles/import', { body: forged });
  assert.notEqual(out.profile.id, kid.profile.id);
  assert.equal(out.profile.name, 'Kid 2');
  const list = (await call(s, '/api/profiles', { method: 'GET' })).profiles;
  assert.equal(list.find((p) => p.id === kid.profile.id).stats.bests.math, 50, 'the real profile is untouched');
});

test('in a room, a profile is used only with its key, and its owner takes their seat back', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const mum = await call(s, '/api/profiles', { body: { name: 'Mum' } });
  const code = await createRoom(s.base);
  const host = await connect(s, code, 'Host');
  const phone = await connect(s, code, 'Mum', { profileId: mum.profile.id, profileKey: mum.key });
  const moved = [];
  phone.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'moved') moved.push(m); });
  // Someone else claims to be Mum's profile without the key: a separate guest seat, not Mum's.
  const pretender = await connect(s, code, 'Mum', { profileId: mum.profile.id });
  assert.notEqual(pretender.last.me, phone.last.me);
  assert.equal(pretender.welcome.name, 'Mum 2');
  // Mum on a second phone, with her key: she takes her own seat, and the first phone is told.
  const second = await connect(s, code, 'Mum', { profileId: mum.profile.id, profileKey: mum.key });
  assert.equal(second.last.me, phone.last.me);
  await sleep(150);
  assert.equal(moved.length, 1);
  assert.equal(host.last.players.filter((p) => p.name.startsWith('Mum')).length, 2, 'Mum and the guest, no third seat');
});

test('a profile from before keys existed is claimed by the first device that uses its name', () => {
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'op-own-'));
  const profiles = require('../server/profiles');
  const old = profiles.upsert({ name: 'Legacy' });
  const first = profiles.save({ name: 'legacy' });
  assert.equal(first.profile.id, old.id);
  assert.equal(first.claimed, true);
  assert.ok(profiles.owns(old.id, first.key));
  const second = profiles.save({ name: 'Legacy' });
  assert.equal(second.error, 'taken');
});

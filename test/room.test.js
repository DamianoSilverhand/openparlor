// Leaving a room, removing someone, and who is host: the rules found at a real game night.
const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, createRoom, connect, sleep } = require('../test-support/helpers');
const { playGame } = require('../test-support/bots');

// Waits until `check()` is true (or fails after `ms`).
async function until(check, ms = 4000, what = 'condition') {
  const t0 = Date.now();
  while (!check()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}

// Collects the messages one client gets that are not state updates (welcome, left, kicked...).
function inbox(c) {
  const got = [];
  c.ws.on('message', (d) => {
    const m = JSON.parse(d);
    if (m.t !== 'state') got.push(m);
  });
  return got;
}

const nameOf = (c, id) => (c.last.players.find((p) => p.id === id) || {}).name;
const hostName = (c) => nameOf(c, c.last.hostId);

test('leaving in the lobby removes you, and a leaving host picks who takes over', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const ana = await connect(s, code, 'Ana');
  const bo = await connect(s, code, 'Bo');
  const cy = await connect(s, code, 'Cy');
  await until(() => ana.last.players.length === 3, 4000, 'three players');
  const boMail = inbox(bo);
  bo.send({ t: 'leave' });
  await until(() => ana.last.players.length === 2, 4000, 'Bo gone');
  assert.ok(boMail.some((m) => m.t === 'left'), 'the phone is told it left');
  await until(() => bo.closed !== null, 4000, 'the socket to close');

  // The host leaves and hands over to Cy, not to the next in line.
  const cyId = cy.last.me;
  ana.send({ t: 'leave', next: cyId });
  await until(() => cy.last.players.length === 1, 4000, 'Ana gone');
  assert.equal(cy.last.hostId, cyId);
});

test('a player who leaves cannot come back with their old seat', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const ana = await connect(s, code, 'Ana');
  const bo = await connect(s, code, 'Bo');
  const { id, token } = bo.welcome;
  bo.send({ t: 'leave' });
  await until(() => bo.closed !== null, 4000, 'leave');
  const back = await connect(s, code, 'Bo', { token });
  assert.notEqual(back.last.me, id, 'a new seat, not the old one');
  assert.equal(ana.last.players.length, 2);
});

test('someone leaving mid-game is kept as "left" until it ends, so the game carries on', async (t) => {
  const s = await startServer({ TIME_SCALE: '0.2' });
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const tv = await connect(s, code, null);
  const people = [];
  for (const n of ['Ana', 'Bo', 'Cy']) people.push(await connect(s, code, n));
  const [ana] = people;
  ana.send({ t: 'pickGame', id: 'draw' });
  await sleep(100);
  ana.send({ t: 'start' });
  await sleep(100);
  ana.send({ t: 'skipRules' });
  await until(() => ana.last.game && ana.last.game.phase === 'choose', 4000, 'the first turn');
  const drawer = ana.last.game.drawer;
  const who = people.find((c) => c.last.me === drawer);
  // The drawer leaves while picking a word (the case that used to leave the TV stuck on a missing player).
  who.send({ t: 'leave' });
  const watcher = people.find((c) => c !== who);
  await until(() => watcher.last.game && (watcher.last.game.drawer !== drawer || watcher.last.game.phase !== 'choose'), 8000, 'the turn to move on');
  const gone = watcher.last.players.find((p) => p.id === drawer);
  assert.ok(gone && gone.left && !gone.connected, 'still listed, marked as left');
  assert.ok(tv.last.players.some((p) => p.id === drawer), 'the TV can still show their name');
  assert.ok(await s.alive());
  assert.doesNotMatch(s.log(), /TypeError|ReferenceError|error in a timer|error handling/);
  // Back in the lobby they are gone for good.
  const host = people.find((c) => c !== who && c.last.me === c.last.hostId);
  host.send({ t: 'lobby' });
  await until(() => !host.last.inGame, 4000, 'the lobby');
  assert.ok(!host.last.players.some((p) => p.id === drawer));
});

test('removing a player mid-game works the same way', async (t) => {
  const s = await startServer({ TIME_SCALE: '0.2' });
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const people = [];
  for (const n of ['Ana', 'Bo', 'Cy']) people.push(await connect(s, code, n));
  const [ana, bo] = people;
  ana.send({ t: 'pickGame', id: 'whosaidthat' });
  await sleep(100);
  ana.send({ t: 'start' });
  await sleep(100);
  ana.send({ t: 'skipRules' });
  await until(() => ana.last.inGame, 4000, 'the game');
  const mail = inbox(bo);
  ana.send({ t: 'kick', id: bo.last.me });
  await until(() => mail.some((m) => m.t === 'kicked'), 4000, 'kicked');
  await until(() => (ana.last.players.find((p) => p.id === bo.last.me) || {}).left === true, 4000, 'marked as left');
  assert.ok(await s.alive());
});

test('the host keeps the role through a short drop, and the game waits', async (t) => {
  const s = await startServer({ TIME_SCALE: '0.2', HOST_GRACE_SECONDS: '60' });
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const ana = await connect(s, code, 'Ana');
  const bo = await connect(s, code, 'Bo');
  await connect(s, code, 'Cy');
  ana.send({ t: 'pickGame', id: 'whosaidthat' });
  await sleep(100);
  ana.send({ t: 'start' });
  await sleep(100);
  ana.send({ t: 'skipRules' });
  await until(() => bo.last.inGame && bo.last.game.phase === 'answer', 4000, 'the answer phase');
  const { token } = ana.welcome;
  const anaId = ana.last.me;
  ana.ws.terminate();
  await until(() => bo.last.hostAway === true, 4000, 'the room to notice');
  assert.equal(bo.last.hostId, anaId, 'still Ana');
  assert.equal(bo.last.game.paused, true, 'the game waits for the host');
  // Ana comes back with her saved seat.
  const back = await connect(s, code, 'Ana', { token });
  assert.equal(back.last.me, anaId);
  await until(() => bo.last.hostAway === false, 4000, 'the host to be back');
  assert.equal(bo.last.hostId, anaId);
  assert.equal(bo.last.game.paused, false, 'the game carries on');
});

test('a host who does not come back in time passes the role on', async (t) => {
  const s = await startServer({ HOST_GRACE_SECONDS: '0.3' });
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const ana = await connect(s, code, 'Ana');
  const bo = await connect(s, code, 'Bo');
  ana.ws.terminate();
  await until(() => bo.last.hostId === bo.last.me, 4000, 'Bo to become host');
  assert.equal(bo.last.hostAway, false);
});

test('asking to be host needs the host to say yes', async (t) => {
  const s = await startServer();
  t.after(() => s.stop());
  const code = await createRoom(s.base);
  const ana = await connect(s, code, 'Ana');
  const bo = await connect(s, code, 'Bo');
  const cy = await connect(s, code, 'Cy');
  bo.send({ t: 'claimHost' }); // the old message name asks too
  await until(() => ana.last.hostAsk, 4000, 'the request');
  assert.equal(ana.last.hostAsk.name, 'Bo');
  assert.equal(hostName(ana), 'Ana', 'nothing changes until Ana answers');
  ana.send({ t: 'answerHost', yes: false });
  await until(() => ana.last.hostAsk === null, 4000, 'the request to close');
  assert.equal(hostName(ana), 'Ana');
  // Only the host can answer.
  cy.send({ t: 'askHost' });
  await until(() => ana.last.hostAsk && ana.last.hostAsk.name === 'Cy', 4000, "Cy's request");
  bo.send({ t: 'answerHost', yes: true });
  await sleep(200);
  assert.equal(hostName(ana), 'Ana');
  ana.send({ t: 'answerHost', yes: true });
  await until(() => hostName(ana) === 'Cy', 4000, 'Cy to be host');
});

test('the host can hand over during a game, and going back to the lobby does not change the host', async (t) => {
  const s = await startServer({ TIME_SCALE: '0.04' });
  t.after(() => s.stop());
  const { bots, host } = await playGame(s, 'minigames', { settings: { games: 3 } });
  const other = bots.find((b) => b !== host);
  // At the final screen anyone may go back to the lobby, but the host stays the host.
  other.send({ t: 'lobby' });
  await until(() => !host.last.inGame, 4000, 'the lobby');
  assert.equal(host.last.hostId, host.last.me);
  // Hand over mid-game.
  host.send({ t: 'start' });
  await sleep(150);
  host.send({ t: 'skipRules' });
  await until(() => host.last.inGame, 4000, 'a new game');
  host.send({ t: 'makeHost', id: other.last.me });
  await until(() => host.last.hostId === other.last.me, 4000, 'the hand-over');
});

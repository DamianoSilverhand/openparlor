import { h, avatar, AVATARS, byId, setServerNow, soundToggle, timer } from '/shared/ui.js';
import '/shared/pwa.js';
import '/shared/store.js';
import { play } from '/shared/sound.js';
import { audienceScreen, reactionBar } from '/sdk/play.js';
import { config, bands, bandId, bandLabel } from '/shared/config.js';
import { t } from '/shared/i18n.js';
import { connect, mergeState } from '/shared/net.js';
import { keepAwake } from '/shared/wake.js';
import { ownedProfiles, profileKey, saveProfile, unlockProfile } from '/shared/offline.js';

// Games are loaded on demand from the paths the server lists in s.games (see docs/GAME-SDK.md).
const loaded = new Map();
const loading = new Map();

function ensureGame(s) {
  const id = s.gameId;
  const meta = (s.games || []).find((g) => g.id === id);
  if (!meta || loaded.has(id) || loading.has(id)) return loaded.get(id) || null;
  for (const href of meta.client.styles || []) {
    if (!document.querySelector(`link[href="${href}"]`)) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }));
  }
  loading.set(id, import(meta.client.play).then((mod) => {
    loaded.set(id, mod);
    if (last) drawScreen(last);
  }).catch((err) => {
    console.error(`Could not load the screens for "${id}"`, err);
    loading.set(id, null);
  }));
  return null;
}
const app = document.getElementById('app');
const room = (new URLSearchParams(location.search).get('room') || '').toUpperCase().slice(0, 4);

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const saveKey = `op:${room}`;

let current = { key: null, api: null };
let last = null;
let joined = false;
let net = null;

function mount(key, build, s) {
  roomControls(joined ? s : null);
  if (current.key === key) return current.api.update && current.api.update(s);
  if (current.api && current.api.destroy) current.api.destroy();
  current = { key, api: build(s) };
  app.replaceChildren(notice, current.api.el, roomBar);
  window.scrollTo(0, 0);
}
const send = (o) => net && net.send(o);

// ---- entry: no room code yet ---------------------------------------------------
function entryScreen(message) {
  const input = h('input', { class: 'input code-input', maxlength: 4, placeholder: 'ABCD', autocapitalize: 'characters', autocomplete: 'off', inputmode: 'text' });
  const go = () => {
    const code = input.value.trim().toUpperCase();
    if (code.length === 4) location.href = `/play?room=${code}`;
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  mount('entry', () => ({
    el: h('div', { class: 'screen' },
      brandLogo(),
      h('h1', { class: 'title' }, 'Join the game'),
      h('p', { class: 'lead' }, 'Type the four letters you can see on the TV.'),
      message && h('div', { class: 'err' }, message),
      input,
      h('button', { class: 'btn block', onclick: go }, 'Continue'),
    ),
  }));
}

// ---- join form --------------------------------------------------------------------
function joinScreen(message) {
  let pick = store.get('op:avatar');
  if (!Number.isInteger(pick)) pick = Math.floor(Math.random() * AVATARS.length);
  let lvl = bandId(store.get('op:level')) || bands[0].id;
  const name = h('input', { class: 'input', maxlength: 14, placeholder: 'Your name', autocomplete: 'nickname', value: store.get('op:name') || '' });
  const grid = h('div', { class: 'avatars' });
  const savedBox = h('div', { class: 'prof-list' });
  const nameLabel = h('label', null, t('profile.name')); // "Or enter a new name" once this phone's own profiles are listed
  const lvlSeg = h('div', { class: 'seg' });
  const drawLvl = () =>
    lvlSeg.replaceChildren(
      ...bands.map((b) => [b.id, b.label]).map(([v, label]) =>
        h('button', { class: v === lvl ? 'on' : '', onclick: () => { lvl = v; drawLvl(); } }, label),
      ),
    );
  drawLvl();
  const draw = () =>
    grid.replaceChildren(
      ...AVATARS.map((_, i) => h('button', { class: i === pick ? 'on' : '', 'aria-label': `Animal ${i + 1}`, onclick: () => { pick = i; draw(); } }, avatar({ avatar: i }))),
    );
  draw();

  let watch = false; // join as audience: react and vote, no seat
  const watchBtn = h('button', { class: 'link watch-toggle', onclick: () => { watch = !watch; watchBtn.textContent = (watch ? '☑ ' : '☐ ') + t('audience.joinAsAudience'); } }, '☐ ' + t('audience.joinAsAudience'));

  const joinWith = (n, av, level, profileId) => {
    store.set('op:name', n);
    store.set('op:avatar', av);
    if (level) store.set('op:level', level);
    send({ t: 'join', room, name: n, avatar: av, level, profileId, profileKey: profileKey(profileId), audience: watch });
  };

  // Only the profiles that belong to this phone are offered. Someone else's name cannot be picked from a list.
  if (config.profiles.enabled) fetch('/api/profiles').then((r) => r.json()).then((d) => {
    const list = ownedProfiles(d.profiles);
    if (!list.length) return;
    nameLabel.textContent = t('profile.orNew');
    savedBox.replaceChildren(
      h('label', { style: { display: 'block', fontFamily: 'var(--display)', fontWeight: 800, marginBottom: '6px' } }, t('profile.tap')),
      h('div', { class: 'prof-grid' },
        list.map((p) =>
          h('button', { class: 'prof-btn', onclick: () => joinWith(p.name, p.avatar, p.level, p.id) },
            avatar(p),
            h('span', { class: 'prof-meta' }, h('b', null, p.name), h('small', null, bands.length > 1 ? bandLabel(p.level) : '')),
          ),
        ),
      ),
    );
  }).catch(() => {});

  // A name that is already someone's profile on another phone: unlock it with its PIN, or choose another name.
  const takenBox = h('div', { class: 'taken', hidden: true });
  const showTaken = (d) => {
    const pin = h('input', { class: 'input', type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: 8, placeholder: t('profile.pin') });
    const msg = h('p', { class: 'status' });
    const unlock = async () => {
      const r = await unlockProfile(d.id, pin.value.trim()).catch(() => ({ error: t('profile.offline') }));
      if (r.profile) return joinWith(r.profile.name, r.profile.avatar, r.profile.level, r.profile.id);
      msg.textContent = r.error;
    };
    pin.addEventListener('keydown', (e) => e.key === 'Enter' && unlock());
    takenBox.replaceChildren(...[
      h('div', { class: 'err' }, d.hasPin ? t('profile.takenPin', { name: d.name }) : t('profile.taken', { name: d.name })),
      d.hasPin && pin,
      d.hasPin && h('button', { class: 'btn block', onclick: unlock }, t('profile.unlock')),
      msg,
    ].filter(Boolean));
    takenBox.hidden = false;
    if (d.hasPin) pin.focus();
  };

  const submit = async () => {
    const n = name.value.trim();
    if (!n) return name.focus();
    takenBox.hidden = true;
    if (config.profiles.enabled) {
      let d = null;
      try {
        d = await saveProfile({ name: n, avatar: pick, level: lvl });
      } catch {}
      if (d && d.profile) return joinWith(d.profile.name, d.profile.avatar, d.profile.level, d.profile.id);
      if (d && d.error === 'taken') return showTaken(d);
    }
    joinWith(n, pick, lvl, null); // profiles off, or the server could not save one: play without saving
  };
  name.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
  mount('join', () => ({
    el: h('div', { class: 'screen' },
      brandLogo(),
      h('h1', { class: 'title' }, `Room ${room}`),
      message && h('div', { class: 'err' }, message),
      savedBox,
      h('div', { class: 'field' }, nameLabel, name),
      takenBox,
      bands.length > 1 && h('div', { class: 'field' }, h('label', null, t('level.label')), lvlSeg),
      h('div', { class: 'field' }, h('label', null, 'Pick an animal'), grid),
      watchBtn,
      h('button', { class: 'btn block push', onclick: submit }, "I'm ready"),
    ),
  }));
}

// The brand logo (when one is configured) above the join screens.
const brandLogo = () => config.brand.logo && h('img', { class: 'brand-logo', src: config.brand.logo, alt: config.brand.name });

function messageScreen(title, body, action, second) {
  mount('msg:' + title, () => ({
    el: h('div', { class: 'screen' },
      h('h1', { class: 'title' }, title),
      h('p', { class: 'lead' }, body),
      action && h('button', { class: 'btn block', onclick: action.fn }, action.label),
      second && h('button', { class: 'btn plain block', onclick: second.fn }, second.label),
    ),
  }));
}

// ---- room controls, under and above every screen once you are in a room ------------------------------------------
// Below: Leave the room, and for the host, Hand over host (which works in a game too). Above: a host who has been asked
// for the role answers here, and everyone sees when the host's phone has dropped and the room is waiting for them.
const roomBar = h('div', { class: 'room-bar' });
const notice = h('div', { class: 'room-notice', hidden: true });
let sheetOpen = null;

function roomControls(s) {
  if (!s) {
    roomBar.replaceChildren();
    notice.hidden = true;
    return;
  }
  const isHost = !s.audience && s.me === s.hostId;
  const others = (s.players || []).filter((p) => p.id !== s.me && p.connected && !p.left);
  roomBar.replaceChildren(...[
    isHost && others.length > 0 && h('button', { class: 'link', onclick: () => openSheet('pass') }, t('room.passHost')),
    h('button', { class: 'link', onclick: () => openSheet('leave') }, t('room.leave')),
  ].filter(Boolean));
  const host = (s.players || []).find((p) => p.id === s.hostId);
  if (isHost && s.hostAsk) {
    notice.className = 'room-notice';
    notice.replaceChildren(
      h('span', null, t('room.wantsHost', { name: s.hostAsk.name })),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: () => send({ t: 'answerHost', yes: true }) }, t('room.allow')),
        h('button', { class: 'btn plain', onclick: () => send({ t: 'answerHost', yes: false }) }, t('room.deny')),
      ),
    );
    notice.hidden = false;
  } else if (!isHost && s.hostAway && host) {
    notice.className = 'room-notice away';
    notice.replaceChildren(h('span', null, t('room.hostAway', { name: host.name })));
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }
  if (sheetOpen) sheetOpen.update(s);
}

// A sheet over the screen. "leave": leave the room (a host also picks who takes over). "pass": hand over host and stay.
function openSheet(mode) {
  if (sheetOpen) sheetOpen.close();
  const back = h('div', { class: 'sheet-back', onclick: (e) => e.target === back && close() });
  const card = h('div', { class: 'card sheet', role: 'dialog', 'aria-modal': 'true' });
  back.append(card);
  function close() {
    back.remove();
    sheetOpen = null;
  }
  function update(s) {
    const isHost = !s.audience && s.me === s.hostId;
    if (mode === 'pass' && !isHost) return close();
    const others = (s.players || []).filter((p) => p.id !== s.me && p.connected && !p.left).slice(0, 30);
    const pick = (p, fn) => h('button', { class: 'pick', onclick: fn }, avatar(p), p.name);
    const leave = (next) => { send({ t: 'leave', ...(next ? { next } : {}) }); close(); };
    card.replaceChildren(...(mode === 'pass'
      ? [
        h('h2', null, t('room.passTitle')),
        h('p', { class: 'lead' }, t('room.passBody')),
        others.map((p) => pick(p, () => { send({ t: 'makeHost', id: p.id }); close(); })),
        h('button', { class: 'btn plain block', onclick: close }, t('room.stay')),
      ]
      : isHost && others.length
        ? [
          h('h2', null, t('room.leaveTitle')),
          h('p', { class: 'lead' }, t('room.leaveHostBody')),
          others.map((p) => pick(p, () => leave(p.id))),
          h('button', { class: 'btn red block', onclick: () => leave() }, t('room.leaveAny')),
          h('button', { class: 'btn plain block', onclick: close }, t('room.stay')),
        ]
        : [
          h('h2', null, t('room.leaveTitle')),
          h('p', { class: 'lead' }, t('room.leaveBody')),
          h('button', { class: 'btn red block', onclick: () => leave() }, t('room.leaveNow')),
          h('button', { class: 'btn plain block', onclick: close }, t('room.stay')),
        ]).flat());
  }
  sheetOpen = { close, update };
  update(last);
  document.body.append(back);
}

// ---- boot ------------------------------------------------------------------------------
if (!room) {
  entryScreen();
} else {
  messageScreen('Connecting...', 'Hold on a second.');
  net = connect({
    onOpen: () => {
      const saved = store.get(saveKey);
      if (saved && saved.token) {
        send({ t: 'join', room, token: saved.token, name: saved.name || store.get('op:name') || 'Player', avatar: saved.avatar });
      } else if (!joined) {
        joinScreen();
      }
    },
    onMessage: (m) => {
      if (m.t === 'welcome') {
        joined = true;
        store.set(saveKey, { token: m.token, name: m.name, avatar: m.avatar });
        const savedLvl = bandId(store.get('op:level'));
        if (savedLvl && bands.length > 1) send({ t: 'level', level: savedLvl });
      } else if (m.t === 'error') {
        store.del(saveKey);
        if (m.code === 'noroom') entryScreen(m.message);
        else joinScreen(m.message);
      } else if (m.t === 'kicked') {
        store.del(saveKey);
        joined = false;
        net.close();
        messageScreen('You were removed', 'The host took you out of the room. You can join again if that was a mistake.', { label: 'Join again', fn: () => location.reload() });
      } else if (m.t === 'moved') {
        store.del(saveKey);
        joined = false;
        net.close();
        messageScreen(t('room.movedTitle'), t('room.movedBody'), { label: t('room.joinAgain'), fn: () => location.reload() });
      } else if (m.t === 'left') {
        store.del(saveKey);
        joined = false;
        net.close();
        messageScreen(t('room.leftTitle'), t('room.leftBody'), { label: t('room.joinAgain'), fn: () => location.reload() }, { label: t('room.home'), fn: () => (location.href = '/') });
      } else if (m.t === 'state') {
        setServerNow(m.now);
        last = mergeState(last, m);
        drawScreen(last, true);
      }
    },
  });
}

// Phones stay awake while a game is on (and while the lobby waits), so nobody misses their turn.
const wake = keepAwake();
let wakeOn = false;

// A bug in one screen must not leave the phone stuck: log it, and build the screen again from scratch on the next update.
function drawScreen(s, withCues = false) {
  try {
    render(s);
  } catch (err) {
    console.error('[play] could not draw this screen:', err);
    current.key = null;
  }
  if (!withCues) return;
  try {
    cues(s);
  } catch (err) {
    console.error('[play] sound cue failed:', err);
  }
}

function render(s) {
  if (!wakeOn) { wakeOn = true; wake.start(); }
  const mod = ensureGame(s); // start loading the chosen game as soon as it is picked
  if (s.audience) {
    if (s.inGame && s.game) return mount('aud:' + s.gameId, (st) => audienceScreen(st, { send }), s);
    return mount('aud-lobby', audienceLobby, s);
  }
  if (s.inGame && s.game) {
    if (!mod) return mount('loading', () => ({ el: h('div', { class: 'screen' }, h('h1', { class: 'title' }, '...')) }), s);
    const scr = mod.screen(s, { send });
    return mount(`game:${s.gameId}:${scr.key}`, scr.build, s);
  }
  if (s.briefing && s.briefing.rules) return mount('briefing:' + s.gameId, briefing, s);
  mount('lobby', lobby, s);
}

// ---- how to play ------------------------------------------------------------------------
function briefing(s) {
  const r = s.briefing.rules;
  const me = byId(s.players)(s.me);
  const isHost = s.me === s.hostId;
  const t = timer();
  const el = h('div', { class: 'screen' },
    h('div', { class: 'me' }, h('span', { class: 'who' }, me && avatar(me), me && me.name), soundToggle()),
    h('h1', { class: 'title' }, 'How to play'),
    h('p', { class: 'lead', style: { fontWeight: 800 } }, s.gameName),
    h('ol', { class: 'rule-list' }, r.steps.map((x) => h('li', null, x))),
    h('div', { class: 'card pad' }, h('div', { class: 'seg-label', style: { marginTop: 0 } }, 'Scoring'), h('p', { class: 'lead', style: { marginTop: '4px' } }, r.scoring)),
    t.el,
    isHost ? h('button', { class: 'btn block push', onclick: () => send({ t: 'skipRules' }) }, "Got it, let's go") : h('p', { class: 'status' }, 'Starting soon...'),
    isHost && h('button', { class: 'link', onclick: () => send({ t: 'cancelRules' }) }, 'Back to the lobby'),
  );
  const up = (s) => t.update({ deadline: s.briefing ? s.briefing.until : 0, timerTotal: s.briefing ? s.briefing.total : 1 });
  up(s);
  return { el, update: up };
}

// ---- lobby for people who are watching ------------------------------------------------------
function audienceLobby(s) {
  const el = h('div', { class: 'screen' });
  function update(s) {
    const me = s.you || null;
    const busy = s.inGame || !!s.briefing;
    el.replaceChildren(...[
      h('div', { class: 'me' }, h('span', { class: 'who' }, me && avatar(me), me && me.name), soundToggle()),
      h('h1', { class: 'title' }, t('audience.lobbyTitle')),
      s.lobbyNote && h('div', { class: 'err' }, s.lobbyNote),
      h('p', { class: 'lead' }, busy ? t('audience.nextGame') : `Waiting for the host to start ${s.gameName}.`),
      h('p', { class: 'lead' }, `${s.players.filter((p) => p.connected).length} playing · ${t('audience.watchingCount', { count: s.audienceCount })}`),
      !busy && h('button', { class: 'btn block push', onclick: () => send({ t: 'role', audience: false }) }, t('audience.takeSeat')),
      reactionBar({ send }),
    ].filter(Boolean));
  }
  update(s);
  return { el, update };
}

// ---- lobby ------------------------------------------------------------------------------
function seg(options, value, onPick) {
  return h('div', { class: 'seg' }, options.map(([v, label]) => h('button', { class: v === value ? 'on' : '', onclick: () => onPick(v) }, label)));
}

// In a big room the lobby shows the host, you, and then as many others as fit, instead of a hundred name tags.
const ROSTER_MAX = 24;
function rosterFor(s, get) {
  if (s.players.length <= ROSTER_MAX) return s.players;
  const first = [get(s.hostId), get(s.me)].filter(Boolean);
  const rest = s.players.filter((p) => !first.includes(p));
  return [...new Set([...first, ...rest])].slice(0, ROSTER_MAX);
}

function lobby(s) {
  const el = h('div', { class: 'screen' });
  let settingsOpen = false;
  function update(s) {
    const prevDetails = el.querySelector('.rules-toggle');
    if (prevDetails) settingsOpen = prevDetails.open;
    const get = byId(s.players);
    const me = get(s.me);
    const isHost = s.me === s.hostId;
    const connected = s.players.filter((p) => p.connected).length;
    const need = s.minPlayers - connected;
    const set = (patch) => send({ t: 'settings', settings: { ...s.settings, ...patch } });
    el.replaceChildren(...[
      h('div', { class: 'me' }, h('span', { class: 'who' }, me && avatar(me), me && me.name), soundToggle()),
      h('h1', { class: 'title' }, isHost ? "You're the host" : "You're in"),
      s.lobbyNote && h('div', { class: 'err' }, s.lobbyNote),
      h('p', { class: 'lead' }, isHost
        ? need > 0
          ? `${s.gameName} needs ${s.minPlayers} players. Share the code ${s.code} with ${need} more.`
          : 'Everyone ready? Choose your settings, then start.'
        : `Waiting for ${get(s.hostId) ? get(s.hostId).name : 'the host'} to start ${s.gameName}.`),
      h('div', { class: 'players' }, rosterFor(s, get).map((p) =>
        h('span', { class: 'tag' + (p.left ? ' left' : p.connected ? '' : ' off') },
          avatar(p),
          p.name,
          p.id === s.hostId && h('span', { class: 'host-pill' }, 'host'),
          isHost && p.id !== s.me && p.connected && h('button', { class: 'pass-host', title: `Make ${p.name} host`, onclick: () => send({ t: 'makeHost', id: p.id }) }, '→ host'),
          isHost && p.id !== s.me && p.connected && h('button', { class: 'pass-host', title: `Move ${p.name} to the audience`, onclick: () => send({ t: 'setRole', id: p.id, audience: true }) }, t('audience.moveToAudience')),
        ),
      ).concat(s.players.length > ROSTER_MAX ? [h('span', { class: 'tag more' }, `+${s.players.length - ROSTER_MAX} more`)] : [])),
      s.audienceCount > 0 && h('p', { class: 'status' }, t('audience.watchingCount', { count: s.audienceCount })),
      !(isHost && s.players.length === 1) && h('button', { class: 'link', style: { alignSelf: 'flex-start', padding: '2px 0' }, onclick: () => send({ t: 'role', audience: true }) }, t('audience.watchOnly')),
      !isHost && h('button', { class: 'link', style: { alignSelf: 'flex-start', padding: '2px 0' }, onclick: (e) => { send({ t: 'askHost' }); if (!config.host.allowClaim && get(s.hostId) && get(s.hostId).connected) e.currentTarget.replaceWith(h('p', { class: 'status' }, t('room.asked'))); } }, config.host.allowClaim ? t('room.claimHost') : t('room.askHost')),
      s.usesLevels && bands.length > 1 && h('div', { class: 'card pad' },
        h('div', { class: 'seg-label', style: { marginTop: 0 } }, t('level.whoHolding')),
        me && !me.level && h('p', { class: 'lead', style: { fontSize: '0.9rem', color: 'var(--tomato)', fontWeight: 800, marginBottom: '6px' } }, t('level.pickOne')),
        seg(bands.map((b) => [b.id, b.hint ? `${b.label} (${b.hint})` : b.label]), me ? me.level : null, (v) => { store.set('op:level', v); send({ t: 'level', level: v }); }),
        h('p', { class: 'lead', style: { fontSize: '0.9rem', marginTop: '8px' } }, s.levelHint),
      ),
      isHost && h('div', { class: 'card pad' },
        h('div', { class: 'seg-label', style: { marginTop: 0 } }, 'Game'),
        seg(s.games.map((g) => [g.id, g.name]), s.gameId, (v) => send({ t: 'pickGame', id: v })),
        h('details', { class: 'rules-toggle', open: settingsOpen, ontoggle: (e) => { settingsOpen = e.currentTarget.open; } },
          h('summary', null, 'Game settings'),
          s.options.map((o) => [h('div', { class: 'seg-label' }, o.label), seg(o.values, s.settings[o.key], (v) => set({ [o.key]: v }))]),
        ),
      ),
      isHost && s.waitingOn.length > 0 && h('p', { class: 'status' }, t('level.waitingHost', { names: s.waitingOn.join(', ') })),
      isHost && h('button', { class: 'btn block push', disabled: need > 0 || s.waitingOn.length > 0, onclick: () => send({ t: 'start' }) }, 'Start the game'),
    ].filter(Boolean));
  }
  update(s);
  return { el, update };
}

// ---- sound: private feedback on your own phone --------------------------------------
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest && e.target.closest('button');
  if (b && !b.disabled && !b.hasAttribute('data-quiet')) play('tap');
});

let prev = null;
const phaseKey = (g) => [g.phase, g.round, g.idx, g.qi, g.turn].join(':');

function cues(s) {
  const p = prev;
  prev = s;
  if (!p || !s.inGame || !s.game || !p.inGame || !p.game) return;
  const g = s.game;
  const pg = p.game;
  const changed = phaseKey(g) !== phaseKey(pg);
  if (changed && g.phase === 'final') {
    const place = g.myTeam !== undefined ? g.standings.findIndex((x) => x.id === g.myTeam) : g.standings.findIndex((x) => x.id === s.me);
    return play(place === 0 ? 'fanfare' : place > 0 && place < 3 ? 'coin' : 'tap');
  }
  const own = (loaded.get(s.gameId) || {}).cues;
  if (own && own.onChange) own.onChange(s, p, changed, play);
}

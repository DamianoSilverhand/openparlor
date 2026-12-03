import { h, avatar } from '/shared/ui.js';
import '/shared/pwa.js';
import { config, bandLabel } from '/shared/config.js';
import { t } from '/shared/i18n.js';
import { cachedProfiles, cacheProfiles, flush, ownedProfiles, pending } from '/shared/offline.js';

const SHOWN = 5; // places listed for each game
const app = document.getElementById('app');
const getJson = (url) => fetch(url).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const day = (iso) => new Date(iso).toLocaleDateString([], { dateStyle: 'medium' });
const ordinal = (n) => {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th';
  return (config.language || 'en').startsWith('en') ? `${n}${tail}` : `${n}.`;
};
const title = (g) => (g.detail ? `${g.gameName} · ${g.detail}` : g.gameName);
const row = (left, right) => h('div', { class: 'stat-row' }, h('span', null, left), h('b', null, right));
const small = (text) => h('small', { class: 'stat-note' }, text);

async function render() {
  if (!config.profiles.enabled) {
    app.replaceChildren(h('div', { class: 'screen' }, h('h1', { class: 'title' }, t('stats.title')), h('p', { class: 'lead' }, t('stats.off')), h('a', { class: 'link', href: '/' }, t('stats.home'))));
    return;
  }
  if (pending()) await flush(); // scores saved offline go first, so the numbers below include them
  // The mini-games come from the server (the built-in ones plus any plugins).
  const [minis, recent, recs, profs] = await Promise.all([getJson('/api/minigames'), getJson('/api/history?limit=10'), getJson('/api/records'), getJson('/api/profiles')]);
  if (profs && !pending()) cacheProfiles(profs.profiles || []);
  const mine = ownedProfiles(cachedProfiles());
  const games = (minis && minis.minigames) || [];
  const nameOf = (id) => (games.find((g) => g.id === id) || { name: id }).name;
  const [boards, histories] = await Promise.all([
    Promise.all(games.map((g) => getJson(`/api/leaderboard?game=${encodeURIComponent(g.id)}&limit=${SHOWN}`))),
    Promise.all(mine.map((p) => getJson(`/api/profiles/${p.id}/history?limit=${SHOWN}`))),
  ]);
  const online = !!recent;

  app.replaceChildren(
    h('div', { class: 'screen' },
      h('div', { class: 'me' }, h('a', { class: 'link', href: '/' }, t('stats.home'))),
      h('h1', { class: 'title' }, t('stats.title')),
      !online && h('p', { class: 'lead' }, t('stats.offline')),
      mine.length > 0 && h('h2', null, t('stats.yours')),
      mine.map((p, i) => yourCard(p, (histories[i] && histories[i].games) || [], nameOf, mine.length === 1)),
      online && [
        h('h2', null, t('stats.best')),
        bestCards(games, boards),
        h('h2', null, t('stats.recent')),
        recent.games.length ? recent.games.map(gameCard) : h('p', { class: 'lead' }, t('stats.noGames')),
        recordCard((recs && recs.records) || [], nameOf),
      ],
    ),
  );
}

// One of this device's own profiles. With several (a shared tablet) each opens with a tap.
function yourCard(p, played, nameOf, open) {
  const bests = Object.entries((p.stats && p.stats.bests) || {}).filter(([, best]) => best > 0).sort((a, b) => nameOf(a[0]).localeCompare(nameOf(b[0])));
  const count = (p.stats && p.stats.gamesPlayed) || 0;
  const about = [config.bands.length > 1 && bandLabel(p.level), count > 0 && (count === 1 ? t('stats.played.one') : t('stats.played', { count }))].filter(Boolean).join(' · ');
  return h('details', { class: 'card pad stat-card', open },
    h('summary', { class: 'stat-who' }, avatar(p), h('span', null, h('b', null, p.name), about && small(about))),
    !bests.length && !played.length && h('p', { class: 'lead' }, t('stats.noneYet')),
    bests.length > 0 && [h('h3', null, t('stats.yourBests')), bests.map(([id, best]) => row(nameOf(id), best))],
    played.length > 0 && [h('h3', null, t('stats.yourGames')), played.map((g) => yourGame(p, g))],
  );
}

function yourGame(p, g) {
  const me = g.results.find((r) => r.profileId === p.id);
  const team = g.teams && me.team && g.teams.find((x) => x.name === me.team);
  const place = team
    ? t('stats.placeTeam', { team: team.name, place: ordinal(team.rank + 1), total: g.teams.length })
    : t('stats.place', { place: ordinal(me.rank + 1), total: g.results.length });
  return row([title(g), small(`${place} · ${day(g.endedAt)}`)], me.score);
}

// Only mini-games somebody has a score in.
function bestCards(games, boards) {
  const cards = games
    .map((g, i) => [g, (boards[i] && boards[i].entries) || []])
    .filter(([, entries]) => entries.length)
    .map(([g, entries]) => h('div', { class: 'card pad stat-card' },
      h('h3', null, g.name),
      entries.map((e, n) => row([`${n + 1}. `, avatar(e), ` ${e.name}`, bands(e.level)], e.best)),
    ));
  return cards.length ? cards : h('p', { class: 'lead' }, t('stats.none'));
}

function gameCard(g) {
  const list = g.teams || g.results;
  return h('div', { class: 'card pad stat-card' },
    h('h3', null, title(g), small(when(g.endedAt))),
    list.slice(0, SHOWN).map((r) => row([`${r.rank + 1}. ${r.name}`, r.members && small(members(r.members))], r.score)),
    list.length > SHOWN && small(t('stats.more', { count: list.length - SHOWN })),
  );
}

const members = (names) => (names.length > 8 ? `${names.slice(0, 8).join(', ')} ${t('stats.more', { count: names.length - 8 })}` : names.join(', '));

// Records are kept per mini-game, group size and handicap setting, so each row says which one it is.
function recordCard(records, nameOf) {
  if (!records.length) return null;
  const sorted = [...records].sort((a, b) => nameOf(a.game_id).localeCompare(nameOf(b.game_id)) || a.players - b.players || a.handicap.localeCompare(b.handicap));
  return [
    h('h2', null, t('stats.records')),
    h('div', { class: 'card pad stat-card' },
      h('p', { class: 'lead' }, t('stats.recordsNote')),
      sorted.map((r) => row([nameOf(r.game_id), small(`${t('stats.players', { count: r.players })} · ${t(r.handicap === 'off' ? 'stats.handicap.off' : 'stats.handicap.on')}`)], r.total)),
    ),
  ];
}

function bands(level) {
  return config.bands.length > 1 && bandLabel(level) ? h('small', { class: 'stat-band' }, bandLabel(level)) : null;
}

render();

#!/usr/bin/env node
// Imports quiz questions from the Open Trivia Database (https://opentdb.com, CC BY-SA 4.0) as content packs.
//
// Three steps, so a person reviews the questions before families see them:
//
//   npm run import:opentdb -- fetch 11          download every question in a category (11 is Film) to output/opentdb/
//   npm run import:opentdb -- prepare 11        convert, filter and flag them into output/opentdb/review-11.json
//      ...read the review file: set "keep": false to drop a question, change "d", fix the wording...
//   npm run import:opentdb -- publish 11        write the kept questions to content/packs/opentdb-film.json
//
// Use "family" instead of a number for every category in FAMILY below, or several numbers: "fetch 11,20,23".
// `list` shows the categories and what each one becomes.
//
// What "prepare" does: decodes the text, turns true/false questions into OpenParlor's true/false format, drops questions
// that mention topics unsuitable for a family evening (see BLOCK), drops exact duplicates of questions already in the
// game, and flags questions whose facts can go out of date (recent years, "current", records) or that look like an
// existing question, so the reviewer looks at them closely. Difficulty: Open Trivia DB's easy and medium become 2, hard
// becomes 3; mark the ones young children can answer as 1 while reviewing.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'output', 'opentdb');
const PACKS = path.join(ROOT, 'content', 'packs');
const API = 'https://opentdb.com';
const WAIT_MS = 5500; // the API allows one request every 5 seconds
const UA = 'OpenParlor-content-import';

// The categories that suit a family game night, and where their questions go: a topic that already exists ("addTo"),
// or a new topic of their own. Categories not listed here (video games, anime, politics, celebrities...) are left out.
const FAMILY = {
  9: { slug: 'general', addTo: 'general' },
  10: { slug: 'books', addTo: 'words' },
  11: { slug: 'film', name: 'Film' },
  12: { slug: 'music', addTo: 'music' },
  16: { slug: 'board-games', name: 'Board Games' },
  17: { slug: 'science', addTo: 'science' },
  19: { slug: 'maths', addTo: 'numbers' },
  20: { slug: 'mythology', name: 'Mythology' },
  21: { slug: 'sports', addTo: 'sports' },
  22: { slug: 'geography', addTo: 'geography' },
  23: { slug: 'history', name: 'History' },
  25: { slug: 'art', name: 'Art' },
  27: { slug: 'animals', addTo: 'animals' },
  28: { slug: 'vehicles', name: 'Vehicles' },
  32: { slug: 'cartoons', name: 'Cartoons & Animation' },
};

// Words that keep a question out of a family game. Matched as whole words (with common endings) in the question and
// every answer. It is deliberately broad: a few harmless questions are lost, which is better than the reverse.
const BLOCK = [
  'kill', 'killed', 'killer', 'killing', 'murder', 'murdered', 'murderer', 'suicide', 'assassin', 'assassinated', 'assassination',
  'drug', 'drugs', 'cocaine', 'heroin', 'marijuana', 'cannabis', 'meth', 'lsd', 'overdose',
  'alcohol', 'alcoholic', 'beer', 'wine', 'vodka', 'whisky', 'whiskey', 'rum', 'gin', 'tequila', 'cocktail', 'drunk', 'brewery', 'liquor',
  'sex', 'sexual', 'sexy', 'porn', 'pornographic', 'nude', 'naked', 'erotic', 'prostitute', 'prostitution', 'rape', 'raped', 'stripper', 'brothel', 'playboy', 'lingerie', 'condom', 'pregnant', 'abortion', 'orgasm',
  'nazi', 'nazis', 'hitler', 'holocaust', 'genocide', 'massacre', 'terrorist', 'terrorism', 'terror', 'bomb', 'bombing', 'bomber',
  'gun', 'guns', 'rifle', 'pistol', 'shotgun', 'shooting', 'gunman', 'torture', 'tortured', 'executed', 'execution', 'beheaded', 'hanged',
  'zombie', 'zombies', 'horror', 'slasher', 'gore', 'gory', 'satan', 'satanic', 'devil', 'demon', 'demonic', 'exorcist', 'cannibal',
  'casino', 'gambling', 'gamble', 'poker', 'roulette', 'blackjack', 'betting', 'lottery',
  'cigarette', 'cigarettes', 'cigar', 'tobacco', 'smoking', 'marlboro',
  'damn', 'hell', 'bitch', 'bastard', 'ass', 'crap', 'shit', 'fuck',
  'rated r', 'r-rated', 'nc-17', 'x-rated', 'explicit',
];
const BLOCK_RE = new RegExp(`\\b(${BLOCK.map((w) => w.replace(/[-]/g, '\\-')).join('|')})\\b`, 'i');

// Facts that can change or that are about "now". A flagged question is kept but marked for a careful look.
const DATED_RE = /\b(20(0[5-9]|[12]\d))\b|\b(currently|current|as of|latest|most recent|newest|recently|this year|still|nowadays|today)\b|\b(record|world record|largest|biggest|tallest|longest|highest|richest|oldest living|most (popular|watched|viewed|streamed|subscribed|followed|expensive|successful)|best-selling|highest-grossing|top-grossing|number one|no\. 1)\b/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const decode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 3));

async function getJson(url) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.status === 429) {
      await sleep(WAIT_MS);
      continue;
    }
    const d = await r.json();
    if (d.response_code === 5) {
      await sleep(WAIT_MS); // rate limited
      continue;
    }
    return d;
  }
  throw new Error(`Open Trivia DB kept refusing ${url}`);
}

// Downloads every question in a category, 50 at a time, with a session token so none repeat. Saved as raw-<id>.json.
async function fetchCategory(id, { refresh = false } = {}) {
  const file = path.join(OUT, `raw-${id}.json`);
  if (!refresh && fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.mkdirSync(OUT, { recursive: true });
  const count = await getJson(`${API}/api_count.php?category=${id}`);
  let left = count.category_question_count.total_question_count;
  await sleep(WAIT_MS);
  const { token } = await getJson(`${API}/api_token.php?command=request`);
  const all = [];
  while (left > 0) {
    await sleep(WAIT_MS);
    const amount = Math.min(50, left);
    const d = await getJson(`${API}/api.php?amount=${amount}&category=${id}&token=${token}&encode=url3986`);
    if (d.response_code === 4 || !d.results || !d.results.length) break; // the token has seen every question
    if (d.response_code !== 0) throw new Error(`Open Trivia DB answered ${d.response_code} for category ${id}`);
    all.push(...d.results);
    left -= d.results.length;
    process.stdout.write(`  category ${id}: ${all.length}\r`);
  }
  const raw = { category: id, fetchedAt: new Date().toISOString(), results: all };
  fs.writeFileSync(file, JSON.stringify(raw, null, 1));
  process.stdout.write(`  category ${id}: ${all.length} questions\n`);
  return raw;
}

// One Open Trivia DB result as an OpenParlor question (or null when it cannot be one).
function convert(r) {
  const q = decode(r.question).replace(/\s+/g, ' ').trim();
  const a = decode(r.correct_answer).trim();
  const wrong = r.incorrect_answers.map((x) => decode(x).trim());
  const d = r.difficulty === 'hard' ? 3 : 2;
  if (r.type === 'boolean') {
    const ans = a.toLowerCase() === 'true' ? 'True' : 'False';
    return { q, a: ans, w: [ans === 'True' ? 'False' : 'True'], d };
  }
  if (wrong.length !== 3 || new Set([a, ...wrong].map(norm)).size !== 4) return null;
  return { q, a, w: wrong, d };
}

// Why a question is left out for a family game, or null when it is fine.
function blocked(item) {
  const m = [item.q, item.a, ...item.w].join(' • ').match(BLOCK_RE);
  return m ? `mentions "${m[1].toLowerCase()}"` : null;
}

// Every quiz question already in the game (core file and packs, except the pack being rebuilt).
function existingQuestions(exceptFile) {
  const out = [];
  const core = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'questions.json'), 'utf8'));
  for (const c of Object.values(core.categories)) out.push(...c.questions);
  for (const f of fs.existsSync(PACKS) ? fs.readdirSync(PACKS) : []) {
    if (!f.endsWith('.json') || f === exceptFile) continue;
    try {
      const p = JSON.parse(fs.readFileSync(path.join(PACKS, f), 'utf8'));
      if (p.type === 'quiz' && Array.isArray(p.questions)) out.push(...p.questions);
    } catch {}
  }
  return out;
}

// Turns raw results into review candidates: { n, keep, flags, why, q, a, w, d }. Dropped ones are kept in the file with
// keep: false and the reason, so a reviewer can bring one back.
function prepare(raw, existing) {
  const seenQ = new Set(existing.map((x) => norm(x.q)));
  const byAnswer = new Map();
  for (const x of existing) {
    const k = norm(x.a);
    if (!byAnswer.has(k)) byAnswer.set(k, []);
    byAnswer.get(k).push(words(x.q));
  }
  const out = [];
  raw.results.forEach((r, i) => {
    const item = convert(r);
    if (!item) return;
    const c = { n: i + 1, keep: true, flags: [], q: item.q, a: item.a, w: item.w, d: item.d };
    const block = blocked(item);
    if (block) Object.assign(c, { keep: false, why: block });
    else if (seenQ.has(norm(item.q))) Object.assign(c, { keep: false, why: 'already in the game' });
    seenQ.add(norm(item.q));
    if (DATED_RE.test([item.q, item.a].join(' '))) c.flags.push('may be out of date');
    const mine = words(item.q);
    const similar = (byAnswer.get(norm(item.a)) || []).some((other) => [...mine].filter((w) => other.has(w)).length >= Math.min(3, mine.size));
    if (similar && c.keep) c.flags.push('looks like a question already in the game');
    if (!c.flags.length) delete c.flags;
    out.push(c);
  });
  return out;
}

// The pack file for a category, from the reviewed candidates that are kept.
function toPack(id, reviewed) {
  const cat = FAMILY[id];
  const questions = reviewed.filter((c) => c.keep !== false).map((c) => ({ q: c.q, a: c.a, w: c.w, d: c.d, ...(c.f ? { f: c.f } : {}), src: 'opentdb' }));
  return {
    type: 'quiz',
    id: `opentdb-${cat.slug}`,
    ...(cat.addTo ? { addTo: cat.addTo } : { name: cat.name }),
    license: 'CC-BY-SA-4.0',
    attribution: `Questions from the Open Trivia Database (https://opentdb.com), category ${id}, CC BY-SA 4.0. Filtered and reviewed for family play; some reworded, difficulty set for OpenParlor's tiers.`,
    questions,
  };
}

function idsFrom(arg) {
  if (!arg) throw new Error('Name a category number, several ("11,20"), or "family".');
  const ids = arg === 'family' ? Object.keys(FAMILY).map(Number) : String(arg).split(',').map(Number);
  for (const id of ids) if (!FAMILY[id]) throw new Error(`Category ${id} is not in the family list (run "list").`);
  return ids;
}

async function main(argv) {
  const [cmd, arg, ...rest] = argv;
  if (cmd === 'list' || !cmd) {
    for (const [id, c] of Object.entries(FAMILY)) console.log(`${String(id).padStart(3)}  ${c.slug.padEnd(12)} ${c.addTo ? `adds to the "${c.addTo}" topic` : `new topic "${c.name}"`}`);
    if (!cmd) console.log('\nCommands: fetch, prepare, publish (see the top of scripts/import-opentdb.js).');
    return;
  }
  const ids = idsFrom(arg);
  for (const id of ids) {
    const slug = FAMILY[id].slug;
    const reviewFile = path.join(OUT, `review-${id}.json`);
    if (cmd === 'fetch') {
      await fetchCategory(id, { refresh: rest.includes('--refresh') });
    } else if (cmd === 'prepare') {
      const raw = await fetchCategory(id);
      const list = prepare(raw, existingQuestions(`opentdb-${slug}.json`));
      fs.writeFileSync(reviewFile, JSON.stringify(list, null, 1));
      const kept = list.filter((c) => c.keep).length;
      console.log(`${id} ${slug}: ${list.length} candidates, ${kept} kept, ${list.length - kept} dropped, ${list.filter((c) => c.flags).length} flagged -> ${path.relative(ROOT, reviewFile)}`);
    } else if (cmd === 'publish') {
      if (!fs.existsSync(reviewFile)) throw new Error(`No review file for ${id}. Run "prepare ${id}" first.`);
      const pack = toPack(id, JSON.parse(fs.readFileSync(reviewFile, 'utf8')));
      const file = path.join(PACKS, `opentdb-${slug}.json`);
      fs.writeFileSync(file, JSON.stringify(pack, null, 2) + '\n');
      console.log(`${id} ${slug}: ${pack.questions.length} questions -> ${path.relative(ROOT, file)}`);
    } else {
      throw new Error(`Unknown command "${cmd}". Use list, fetch, prepare or publish.`);
    }
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { FAMILY, convert, blocked, prepare, toPack, DATED_RE };

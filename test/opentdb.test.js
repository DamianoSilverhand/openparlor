// The Open Trivia DB importer (no network: it works on saved results) and packs that add to an existing quiz topic.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT } = require('../test-support/helpers');
const { convert, blocked, prepare, toPack, FAMILY } = require('../scripts/import-opentdb');

const enc = (s) => encodeURIComponent(s);
const result = (q, a, wrong, { type = 'multiple', difficulty = 'medium' } = {}) => ({ type, difficulty, category: enc('Film'), question: enc(q), correct_answer: enc(a), incorrect_answers: wrong.map(enc) });

test('results are decoded and converted, true/false included', () => {
  assert.deepEqual(convert(result('Who directed "Jaws"?', 'Steven Spielberg', ['George Lucas', 'James Cameron', 'Ridley Scott'])),
    { q: 'Who directed "Jaws"?', a: 'Steven Spielberg', w: ['George Lucas', 'James Cameron', 'Ridley Scott'], d: 2 });
  assert.deepEqual(convert(result('The sky is green.', 'False', ['True'], { type: 'boolean', difficulty: 'hard' })),
    { q: 'The sky is green.', a: 'False', w: ['True'], d: 3 });
  assert.equal(convert(result('Broken?', 'A', ['A', 'B', 'C'])), null, 'a repeated option cannot be a question');
});

test('the family filter drops unsuitable questions by whole word', () => {
  const q = (text, a = 'x') => ({ q: text, a, w: ['y', 'z', 'w'] });
  assert.match(blocked(q('Which horror film features a clown?')), /horror/);
  assert.match(blocked(q('Who said it?', 'A gunman')), /gunman/);
  assert.equal(blocked(q('Which planet is called the Red Planet?', 'Mars')), null);
  assert.equal(blocked(q('What is a shell made of?', 'Calcium carbonate')), null, '"hell" inside "shell" is fine');
  assert.equal(blocked(q('Who wrote "Hamlet"?', 'Shakespeare')), null);
});

test('prepare drops duplicates and blocked questions, and flags dated or similar ones', () => {
  const existing = [{ q: 'Which country gave the Statue of Liberty to the United States?', a: 'France', w: ['Spain', 'Italy', 'Germany'], d: 2 }];
  const raw = { results: [
    result('Which film won Best Picture in 2019?', 'Parasite', ['1917', 'Joker', 'Green Book']),
    result('Which country gifted the Statue of Liberty to the United States?', 'France', ['Spain', 'England', 'Germany']),
    result('Which zombie film came out first?', 'Night of the Living Dead', ['Dawn', 'Day', 'Land']),
    result('Which country gave the Statue of Liberty to the United States?', 'France', ['Spain', 'England', 'Germany']),
  ] };
  const out = prepare(raw, existing);
  assert.equal(out.length, 4);
  assert.deepEqual(out[0].flags, ['may be out of date']);
  assert.equal(out[0].keep, true);
  assert.deepEqual(out[1].flags, ['looks like a question already in the game']);
  assert.equal(out[2].keep, false);
  assert.match(out[2].why, /zombie/);
  assert.equal(out[3].keep, false);
  assert.equal(out[3].why, 'already in the game');
});

test('publishing keeps only reviewed questions, with the credit and the right topic', () => {
  const reviewed = [
    { n: 1, keep: true, q: 'A?', a: 'a', w: ['b', 'c', 'd'], d: 1, flags: ['may be out of date'] },
    { n: 2, keep: false, why: 'mentions "gun"', q: 'B?', a: 'a', w: ['b', 'c', 'd'], d: 2 },
  ];
  const film = toPack(11, reviewed);
  assert.equal(film.id, 'opentdb-film');
  assert.equal(film.name, 'Film');
  assert.equal(film.license, 'CC-BY-SA-4.0');
  assert.deepEqual(film.questions, [{ q: 'A?', a: 'a', w: ['b', 'c', 'd'], d: 1, src: 'opentdb' }]);
  const music = toPack(12, reviewed);
  assert.equal(music.addTo, FAMILY[12].addTo);
  assert.equal(music.name, undefined);
});

test('a quiz pack can add its questions to an existing topic', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'op-addto-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(ROOT, 'content'), dir, { recursive: true });
  // Only the core files, so the count below does not depend on the packs that ship with the game.
  fs.rmSync(path.join(dir, 'packs'), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'packs'));
  const extra =Array.from({ length: 5 }, (_, i) => ({ q: `Extra music question ${i}?`, a: 'Yes', w: ['No', 'Maybe', 'Never'], d: 2 }));
  fs.writeFileSync(path.join(dir, 'packs', 'more-music.json'), JSON.stringify({ type: 'quiz', id: 'more-music', addTo: 'music', questions: extra }));
  fs.writeFileSync(path.join(dir, 'packs', 'lost.json'), JSON.stringify({ type: 'quiz', id: 'lost', addTo: 'nowhere', questions: extra }));
  const script = `process.env.CONTENT_DIR = ${JSON.stringify(dir)}; const c = require('./server/content'); const v = c.validateAll();
    console.log(JSON.stringify({ music: c.questions.music.questions.length, name: c.questions.music.name, topics: Object.keys(c.questions), problems: v.problems }));`;
  const out = spawnSync(process.execPath, ['-e', script], { cwd: ROOT, encoding: 'utf8' });
  const r = JSON.parse(out.stdout.trim().split('\n').pop());
  const core = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'questions.json'), 'utf8')).categories.music.questions.length;
  assert.equal(r.music, core + 5, 'the five questions joined the Music topic');
  assert.equal(r.name, 'Music', 'the topic keeps its name');
  assert.ok(!r.topics.includes('more-music'), 'no second topic');
  assert.ok(!r.topics.includes('lost'));
  assert.ok(r.problems.some((p) => /nowhere/.test(p)), 'a pack adding to a missing topic is reported');
});

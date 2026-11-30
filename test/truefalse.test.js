// True/false quiz questions: one wrong answer, always shown as True then False, and never the final wager question.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { startServer, ROOT } = require('../test-support/helpers');
const { playGame, defaultAct } = require('../test-support/bots');

// A copy of the content with one true/false-only topic.
function contentWith(t, pack) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'op-tf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.cpSync(path.join(ROOT, 'content'), dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'packs', 'tf.json'), JSON.stringify(pack));
  return dir;
}

const statements = [];
for (const d of [1, 2, 3]) for (let i = 0; i < 10; i++) statements.push({ q: `Statement ${d}-${i} is true.`, a: i % 2 ? 'false' : 'TRUE', w: [i % 2 ? 'true' : 'False'], d });
const TF_PACK = { type: 'quiz', id: 'tf', name: 'True or false', mixIn: false, questions: statements };

test('the validator accepts true/false questions and still rejects other two-answer ones', (t) => {
  const good = contentWith(t, TF_PACK);
  const ok = spawnSync(process.execPath, ['scripts/validate-content.js'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CONTENT_DIR: good } });
  assert.equal(ok.status, 0, ok.stderr);
  const bad = contentWith(t, { ...TF_PACK, questions: [...statements, { q: 'Is this yes?', a: 'Yes', w: ['No'], d: 1 }] });
  const out = spawnSync(process.execPath, ['scripts/validate-content.js'], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, CONTENT_DIR: bad } });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /true\/false/);
});

test('a true/false topic plays as True, False, and the final wager is a four-answer question', async (t) => {
  const s = await startServer({ TIME_SCALE: '0.04', CONTENT_DIR: contentWith(t, TF_PACK) });
  t.after(() => s.stop());
  const seen = new Map(); // question text -> { options, finale }
  const act = (bot, m, all) => {
    const g = m.game || {};
    if ((g.phase === 'question' || g.phase === 'wager') && g.q && g.options) seen.set(g.q, { options: g.options, finale: !!g.finale });
    return defaultAct(bot, m, all);
  };
  const { phases } = await playGame(s, 'quiz', { settings: { rounds: 1, teams: 2, cats: 'tf', finale: 'on' }, act });
  assert.ok(phases.includes('final'), phases.join(' > '));
  const regular = [...seen.entries()].filter(([, v]) => !v.finale);
  const finale = [...seen.entries()].filter(([, v]) => v.finale);
  assert.ok(regular.length > 0, 'questions were asked');
  for (const [q, v] of regular) {
    assert.match(q, /^Statement/);
    assert.deepEqual(v.options, ['True', 'False'], q);
  }
  for (const [q, v] of finale) assert.equal(v.options.length, 4, `the final question is not true/false: ${q}`);
  assert.doesNotMatch(s.log(), /TypeError|ReferenceError|error in a timer|error handling/);
});

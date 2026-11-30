# Content licence

The code in this repository is licensed under the MIT License (see [LICENSE](LICENSE)).

The **content** that ships with it is licensed separately, under the
**Creative Commons Attribution-ShareAlike 4.0 International** licence (CC BY-SA 4.0):

- the quiz questions, prompts and word lists in `content/` (`questions.json`, `prompts.json`, `words.json`,
  `scramble.json`, `literacy.json`), and
- any pack in `content/packs/` that does not state a different licence in its own `license` field.

You may share and adapt this content, including commercially, if you give appropriate credit, say if you made changes,
and distribute your adaptations under the same licence. The full licence text and a plain-language summary are at
<https://creativecommons.org/licenses/by-sa/4.0/> (legal code: <https://creativecommons.org/licenses/by-sa/4.0/legalcode>).

Suggested credit: "Questions and word lists from OpenParlor, CC BY-SA 4.0".

## Content from other sources

- `content/packs/opentdb.json` ("Trivia Mix") and every `content/packs/opentdb-*.json` contain questions from the
  [Open Trivia Database](https://opentdb.com), licensed CC BY-SA 4.0. They were filtered and reviewed for family play;
  some were reworded, some wrong answers replaced, fun facts added, and difficulty set for OpenParlor's tiers. Each
  question carries `"src": "opentdb"`, and each pack names its Open Trivia DB category in `attribution`. They were made
  with `scripts/import-opentdb.js`.

## What this does and does not cover

- It covers the **text** of the questions, prompts and word lists. Facts themselves are not owned by anyone.
- It does **not** change the licence of the code. Share-alike applies to copies and adaptations of the content, not to
  software that loads it.
- The app uses no third-party images, sounds or fonts: sounds are generated in the browser, the typeface is the system
  font, and the avatars are emoji. The app icons in `public/icons/` are original artwork made by `scripts/make-icons.js`
  and are covered by the MIT licence.

## Your own packs

A pack you write for your own use stays yours. A pack file can carry a `"license"` field (for example `"CC0-1.0"`) so
anyone who receives it knows its terms. If you contribute a pack to this repository, you agree it may be distributed
under CC BY-SA 4.0 unless you state otherwise when you contribute it.

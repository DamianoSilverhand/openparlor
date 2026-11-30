# Content packs

Add your own questions, prompts and words without touching any code. Put one JSON file per pack in `content/packs/`, restart the server, and the new content appears in the game settings. Run `npm run validate` to check your files. Anything invalid is skipped with a message that names the file and the item, and the server still starts.

Common fields:

- `type`: `quiz`, `prompts`, `words`, `scramble` or `literacy`.
- `id`: lowercase letters, numbers, `-` or `_` (up to 40). Must be unique within its type.
- `name`: shown to players.
- `mixIn`: optional, default `true`. Set `false` to keep the pack out of the "Mix" choice, so it is used only when someone picks it.
- `license`: optional, for example `"CC0-1.0"`. A good habit if you share the pack.

Difficulty uses three tiers: `easy`, `medium` and `hard` (quiz questions use `d`: 1, 2 or 3). Each player's band maps to a tier (see [CONFIG.md](CONFIG.md)).

## Quiz topic

    {
      "type": "quiz",
      "id": "club-trivia",
      "name": "Club trivia",
      "questions": [
        { "q": "Which planet is closest to the Sun?", "a": "Mercury", "w": ["Venus", "Mars", "Earth"], "d": 1, "f": "A year on Mercury lasts 88 Earth days." }
      ]
    }

Each question needs `q` (the question), `a` (the right answer), exactly three wrong answers in `w`, and a difficulty `d`. `f` is an optional fun fact shown after the answer. The right answer must not be repeated in `w`.

**True or false:** write the statement as `q`, put `"True"` or `"False"` in `a` and the other one in `w`. It is always shown as True, then False. True/false questions are never used for the final wager, since a guess is right half the time.

    { "q": "The Hundred Years' War lasted more than a hundred years.", "a": "True", "w": ["False"], "d": 2 }

Aim for at least 10 questions per difficulty so a game does not run out.

**Adding to a topic that already exists:** use `addTo` with the topic's id instead of a `name`. The questions join that topic, so there is one "Music" in the settings, not two. The built-in topic ids are `animals`, `sports`, `music`, `puzzles`, `geography`, `science`, `food`, `general`, `words` and `numbers`; a pack can also add to a topic another pack created.

    { "type": "quiz", "id": "more-music", "addTo": "music", "questions": [ ... ] }

## Importing from Open Trivia DB

`scripts/import-opentdb.js` turns categories of the [Open Trivia Database](https://opentdb.com) (CC BY-SA 4.0) into packs, in three steps so a person reviews the questions first:

    npm run import:opentdb -- list            the family categories and where each goes
    npm run import:opentdb -- fetch 11        download a category (or "family" for all of them) to output/opentdb/
    npm run import:opentdb -- prepare 11      convert, filter and flag them into output/opentdb/review-11.json
    npm run import:opentdb -- publish 11      write the kept ones to content/packs/opentdb-film.json

`prepare` drops questions that mention topics unsuitable for a family evening, and exact duplicates of questions already in the game. It flags questions whose facts may be out of date or that look like an existing question. In the review file, set `"keep": false` to drop a question, change `"d"` (set 1 for ones young children can answer), or fix the wording; then `publish`. Re-running `prepare` starts the review again, so publish first. The categories it accepts, and the topic each one feeds, are in `FAMILY` at the top of the script.

## Who Said That? prompts

    { "type": "prompts", "id": "office", "name": "At the office", "prompts": ["What is the worst meeting snack?"] }

## Draw & Guess words

    { "type": "words", "id": "tools", "name": "Tools", "easy": ["hammer"], "medium": ["wrench"], "hard": ["spirit level"] }

## Word Builder (Mini-Games)

Extra words are added to the existing lists. Each needs the word `w` and a clue `c` that does not contain the word. `ok` lists optional alternative spellings.

    { "type": "scramble", "words": { "easy": [{ "w": "kettle", "c": "Boils water" }], "medium": [], "hard": [] } }

## Word Match (Mini-Games)

    { "type": "literacy", "questions": { "easy": [{ "q": "Pick the correct spelling:", "a": "because", "w": ["becuase", "becos"] }] } }

## Core content

The built-in content is in `content/questions.json`, `prompts.json`, `words.json`, `scramble.json` and `literacy.json`. Do not edit those if you want to keep upgrading: add a pack instead.

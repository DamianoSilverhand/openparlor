# Fact-checking the built-in content

The built-in bank was drafted with AI help. Before 0.1.0 a person should check it.

## How

1. `npm run review > review.csv` and open it in a spreadsheet (one row per quiz question).
2. For each row, confirm the right answer against a reliable source (an encyclopaedia, an official site, a dictionary), and
   confirm the three wrong answers are really wrong. Write the source and `y`, `n` or `fix` in the last two columns.
3. Fix problems in `content/questions.json`. When a question has been checked you can add `"reviewed": true` and, if you
   like, `"src": "https://…"` to it. The loader ignores both, so they are only a record.
4. Run `npm run validate` and `npm test`.

Also skim `content/literacy.json` (spellings and meanings) and `content/scramble.json` (clues) in the same way.

## First pass already done

A read-through of all 300 questions found and fixed: a repeated pattern question, a violin question given away by another
question, a "wrong" answer to the affect/effect question that is valid in psychology, and a marathon distance option that
was too close to the true value. Nothing else looked wrong, but this was a reviewer reading, not a source check.

Things a human reviewer should look at closely: record-style facts that can change (largest, longest, most), "about"
figures, and questions that assume one country's customs (for example Halloween, the four seasons).

## Trivia Mix (Open Trivia DB)

`content/packs/opentdb.json` has 46 questions from the Open Trivia Database (CC BY-SA 4.0): 22 multiple choice picked from
a batch of 50, and 24 true/false picked from a batch of 50 true/false. Left out: questions that do not suit a family
evening (violent games and films, a terror attack, adult cartoons, gambling, politics), very niche ones (anime studios,
album counts) and ambiguous ones. The answers were read once against general knowledge, not checked against sources, so
they need the same human check.

True/false facts go out of date easily. Two from the batch were dropped for that reason: "Russia's surface area is
slightly larger than Pluto's" (Open Trivia DB says true, but with Pluto's measured size it is the other way round) and
"Minecraft can be played with a VR headset" (support ended in 2025). Statements were reworded where the original was
loose, for example the date Germany surrendered became a question about VE Day.

## The Open Trivia DB topics

`content/packs/opentdb-*.json` hold 1,849 questions imported with `npm run import:opentdb` from 15 Open Trivia DB
categories (about 3,200 questions before filtering). Every question was read once:

- The word filter in the importer dropped questions about violence, drugs, alcohol, gambling, horror and similar.
- The review then dropped adult films, shows and lyrics; atrocities, terror attacks, nuclear weapons and deaths;
  politically charged topics; hobby-only trivia (Magic: The Gathering, engine codes, record labels); disputed or
  ambiguous claims; and questions that gave each other away or repeated one already in the game.
- Joke wrong answers were replaced, spellings fixed, and the easy ones for young children marked as difficulty 1.

Errors found in Open Trivia DB itself and fixed or dropped (so expect more): chromosomes (23 pairs, not 23), adult teeth,
the sphere formula (volume, not area), "integration is the reverse of derivation", ribosomes and DNA, El Niño's
direction, the number of UN members (193), the year the White House burned (1814), the Eureka Rebellion (1854), the
first object in space, Disney's first CGI film, and "water is not blue". Out of date and dropped or reworded: England's
top scorer, the seven-title Formula One record, Tennessee's largest city, Norway and Slovakia's populations, a
Rolls-Royce that now exists, and who has the most fast-food restaurants.

What a reviewer should check first: anything with "largest", "most", "first", "record" or a recent year; populations;
sports results; and true/false statements, which can be wrong in a way the wording hides. The review files with every
decision (kept, dropped and why) are in `output/opentdb/` after running the importer, which is not committed.

## Word Match and Word Builder (skimmed)

All 120 Word Match items and 240 Word Builder clues were read once. Fixed: two Word Builder clues that gave away each
other's answers (planet and earth, animal and creature) and one Word Match answer much longer than its wrong options.
Spelling follows British English (colour, neighbour, centre), so an American-English pack would need its own spellings.
Word Builder accepts only the target word plus any `ok` alternatives, so anagram pairs such as earth and heart are not
accepted for each other; the clue decides which word is meant.

# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/), and the project
uses [Semantic Versioning](https://semver.org/) once it has a first release.

## [Unreleased]

First public version, preparing for 0.1.0.

### Brand

- A logo: an open doorway with a p in it and a dot for you in the room. SVG files are in `brand/`, the app icons are drawn from
  the same shapes, and `docs/BRAND.md` explains how to use it.

### Games and play

- Trivia Mix: a quiz topic of 46 questions (22 multiple choice, 24 true/false) from the Open Trivia Database (CC BY-SA
  4.0), chosen for family play.
- True/false quiz questions: one wrong answer, always shown as True then False, never used for the final wager.
- 1,849 more quiz questions from 15 Open Trivia Database categories, each filtered and reviewed for family play. Seven new
  topics (Film, History, Mythology, Art, Board Games, Vehicles, Cartoons & Animation) and more questions for General
  Knowledge, Science, Geography, Sports, Music, Animals, Words & Stories and Numbers & Logic. The quiz now has 18 topics
  and 2,195 questions.
- Quiz packs can add to an existing topic (`"addTo"`), and `npm run import:opentdb` fetches, filters and publishes Open
  Trivia DB categories in reviewable steps.
- Neutral built-in content: 300 quiz questions, 120 prompts (plus an opt-in Grown-ups pack), 250 drawing words, 80 Word Builder
  words and 40 Word Match items per level. Still to be fact-checked by a person before release.

- Four games: Who Said That?, Draw & Guess, Quiz Show and Mini-Games (eight mini-games), each with a How to play screen.
- Solo Practice with saved profiles, personal bests and daily streaks, a scores page, and a download, import and delete
  control for your own data.
- Host controls: pause, pass host, and (optionally) let anyone take over.

- Rooms of 100: updates are batched and slimmed down, 144 distinguishable avatars, and the games scale (Who Said That? shows 12
  answers a round with 8-name ballots, Draw & Guess has ten artists in big rooms, the quiz makes teams automatically, long
  lists show the top and your own place). Tested with 100 simulated phones.
- Audience: people can choose to watch, the host can move players, latecomers watch until the game ends, and watchers send
  emoji reactions to the TV and vote in a quiz crowd poll. They never score. No limit on players by default.

### Rooms and profiles (from a real game night)

- **Leave the room** from any phone screen. A leaving host chooses who takes over. Someone who leaves or is removed during
  a game stays listed as "left" until it ends, so the game carries on (removing the drawer used to stall Draw & Guess).
- **The host cannot be taken over.** Players ask to be host and the host answers. Going back to the lobby no longer makes
  you the host. A host whose phone drops keeps the role for 45 seconds while the game pauses. The host can hand over during
  a game. `host.allowClaim` brings back instant takeovers.
- **Profiles belong to their devices.** Each device gets its own key; only the phone that made a profile (or one unlocked
  with its optional PIN) can play as it, change it, download it or delete it. A taken name is refused instead of shared.
  Owners joining from a second phone get their own seat back.
- **Scores page:** starts with your own profiles (personal bests and latest room games), names games and quiz topics, lists
  quiz results by team, shows only mini-games that have scores (plugins included) and labels each group record with its
  group size and handicap setting.
- Old name tags of people who left the lobby are cleared after three minutes.
- The TV and phones keep working when one screen hits an error.
- The keep-awake video fallback is no longer blocked by the content security policy.

### Configuration and content

- Configurable bands (difficulty groups) with presets for family, classroom and party, a configurable brand name, limits and
  per-game default settings.
- Content packs: drop JSON files into `content/packs/` to add quiz topics, prompts, word lists and mini-game word lists.
  `npm run validate` checks them, and a broken pack never stops the server.

### Platform

- Game SDK: games and mini-games are plugins with manifests, loaded from `games/`, `minigames/` and `plugins/`. Two
  complete examples and full documentation.
- SQLite storage (Node's built-in `node:sqlite`, Node 22.13 or newer) with migrations, daily backups and import of the older
  JSON files.
- Installable app: manifest and icons, screens stay awake, a reconnecting socket with a heartbeat, optional https, a
  service worker and offline Solo Practice with a queue that sends scores when the connection returns.
- Hardened server: limits on message size, rate and rooms, security headers, and handling of malformed input.

### Project

- MIT licence for code, CC BY-SA 4.0 for the content, CI, lint, issue templates, a contributing guide, a code of conduct and a
  security policy.

# Data and backups

OpenParlor keeps its data in one SQLite file, `data/openparlor.db`, created on first start. It uses Node's built-in `node:sqlite`, so there is nothing extra to install. This needs **Node 22.13 or newer**; older versions print a clear message and stop.

Set `DATA_DIR` to keep the data somewhere else. The `data/` folder is not committed.

## What is stored

| Table | Contents |
|---|---|
| `profiles` | Name, animal, band and play count for each saved profile, and the PIN hash if one is set. |
| `profile_keys` | A hash of each device key a profile has (see below). |
| `profile_game_stats` | Personal best, plays and daily streak for each profile and mini-game. |
| `scores` | Every mini-game score, from solo practice and from rooms. |
| `records` | Group records for "play together" mini-games. |
| `games`, `game_results` | Every finished room game and each player's score, rank and team (for games played in teams). Names are kept as played, including guests who had no profile. |
| `meta`, `schema_migrations` | Bookkeeping. |

If `profiles.enabled` is `false` in the config, nothing about people is saved: no profiles, scores or game history. Group records (a total per game and group size, with no names) are still kept.

Quiz questions, prompts and words are not in the database. They stay in JSON files so they are easy to share and review (see [CONTENT-PACKS.md](CONTENT-PACKS.md)).

## Scores page

`/stats` starts with **Your scores**: the profiles on this device, with their personal bests and latest room games. Below it are the best scores for each mini-game that has any (plugins included), the most recent games (by team when there were teams) and the group records. Games played before teams were saved list each player with their team's score.

With no connection, the page shows the personal bests saved on this device.

## Your own data

- **Download:** in Solo Practice, choose **Download my data** to get one profile as a JSON file. The file contains this device's key for the profile, so keep it private: importing it on another device brings the profile with it.
- **Import:** on the Solo Practice profile screen, choose **Import a profile**. If the profile still exists and the file carries one of its keys, its scores are merged (the best of each is kept); otherwise it is added as a new profile, with a number after the name if the name is taken.
- **Delete:** **Delete my profile** removes the profile and its personal stats. Results of past room games stay, with the name but no link to the profile.

## Who a profile belongs to

There are no accounts. Instead, a profile belongs to the devices that hold one of its **keys**:

- The device that creates a profile gets a key for it (the browser keeps it; the server keeps only a hash, in `profile_keys`).
- Only a device with a key can play as the profile, rename it, save scores to it, download it or delete it. Everyone else sees only the profiles on their own device, and typing a name that is someone's profile is refused.
- **A PIN** (optional, 4 to 8 digits, set in Solo Practice) lets the owner unlock the profile on another phone or tablet, which then gets a key of its own. Five wrong PINs lock the profile for five minutes. The PIN is stored as a salted scrypt hash.
- A shared family tablet simply holds the keys of everyone who made a profile on it.
- If the owner joins a room from a second phone, they take their own seat back instead of joining twice.
- Profiles saved before keys existed have no owner yet. The first device that uses the name claims it (and can then set a PIN).

This keeps people from playing as each other or wiping each other's scores at a party. It is not a login: someone with the device, or the exported file, has the profile.

The same things are available over HTTP: `GET /api/profiles/<id>/export`, `POST /api/profiles/import`, `DELETE /api/profiles/<id>`, `POST /api/profiles/<id>/pin`, `POST /api/profiles/<id>/unlock`, `GET /api/profiles/<id>/history`, `GET /api/leaderboard?game=math`, `GET /api/history`, `GET /api/records`. Changing, exporting or deleting a profile needs the `X-Profile-Key` header; the history, leaderboard and records are readable by anyone on the network. Turn profiles off if that is a problem.

## Backups

A backup is written to `data/backups/` when the server starts and then once a day, and the newest 7 are kept. To make one right now:

    npm run backup

To restore, stop the server and copy a backup over `data/openparlor.db` (delete `openparlor.db-wal` and `openparlor.db-shm` next to it first).

## Upgrading from the JSON files

Older versions saved `data/profiles.json` and `data/records.json`. On first start these are imported into the database and renamed to `profiles.json.imported` and `records.json.imported`; they are never deleted. Levels such as `kid` and `grownup` are mapped onto your configured bands. A file that cannot be read is left alone and reported in the log. Running the import twice does not create duplicates.

## Schema changes

The schema is versioned with numbered files in `server/db/migrations/`. New versions apply their migrations automatically at start-up, each in a transaction. A database made by a newer version is refused with an explanation instead of being changed.

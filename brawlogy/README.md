# Brawlogy

Rarity-scored spellcasting trivia. Every answer is a spell; the rarer the answer, the stronger the spell. Solo (7 rounds of Cast or Recast) or multiplayer rooms of 2 to 20 with Brawls.

**Source of truth:** https://github.com/theNoob649/Brawlogy. Game Galaxy carries a synced copy of this folder (`python tools/sync_brawlogy.py` in the Game Galaxy repo), so make changes in the Brawlogy repo and sync them over.

The same package runs in two places:

| Where | URL | How it's mounted |
|---|---|---|
| Its own website | `/` (game at `/play`, room links at `/join/ABCD`) | `brawlogy/site.py` (`create_app()`), served by `brawlogy/wsgi.py` |
| Game Galaxy | `/fun/brawlogy` (game frame loads `/brawlogy/play`) | `brawlogy.init_app(app, url_prefix="/brawlogy", embed="gg", ...)` in Game Galaxy's `app.py` |

Saves, achievements and settings live in the player's browser. Inside Game Galaxy they go through the game bridge (`GG.save` / `GG.unlock`); on the standalone site they're in `localStorage`. The two sites keep separate rooms: a code made on one doesn't work on the other.

## How it fits together

| File | What it does |
|---|---|
| `content.py` | Loads the theme packs in `packs/*.txt` and matches typed answers: case, accents, plurals, small typos, and a dropped title or part of a name on people and character prompts. |
| `rarity.py` | Answer counts per prompt and the tier they earn. Seeded from the pack files, replaced gradually by real plays; written in batches by a background thread. |
| `rooms.py` | Multiplayer rooms: lobby (pack voting, host-only settings), rounds, reveal, Brawls, scores, final podium. |
| `moderation.py` | Room name filter. |
| `web.py` | The blueprint: the game page, solo API, room API, WebSocket, QR codes. |
| `site.py` | The standalone website around the game: landing page, how to play, packs, privacy, favicon and web manifest. |
| `static/js/` | `app.js` (screens and game flow), `net.js` (WebSocket with polling fallback), `sprites.js` (all pixel art, drawn in code), `scene.js` (the animated night-sky backdrop), `audio.js` (synthesized sound), `fx.js` (particles). |
| `static/img/` | Favicons and app icons (made by `tools/make_icons.py` in the Brawlogy repo) and the share image. |

Add `?poll=1` to a game URL to force the HTTP polling fallback instead of the WebSocket.

## Pack file format

```
name: Animals
color: #4ADE80
icon: paw
blurb: Mammals, birds, reptiles and breeds.

? Name a mammal                 a round prompt
1: dog, cat, horse              tier lines, most common first (1 = what everyone says,
2: ...                          6 = valid but absurdly rare); aliases with "|"
+ Name a big cat                also accept that prompt's answers, two tiers rarer
! Name a big cat                a narrower prompt, used only for Brawls
```

The tier lines only seed rarity. Prompts need at least 5 answers. If an answer is listed twice, the first listing wins, so a prompt's own tier lines beat anything it includes.

A typo is only forgiven when it is close to exactly one answer and isn't itself an answer to some other prompt, so "Charizard" can't slip through as "Charmander". Every answer on a list counts as right, so keep the lists strict: putting evolved forms under "Name a Pokemon starter" would make all of them pass.

# Brawlogy

Rarity-scored spellcasting trivia. Every answer is a spell; the rarer the answer, the stronger the spell. Solo (7 rounds of Cast or Recast) or multiplayer rooms of 2 to 20 with Brawls.

**Source of truth:** https://github.com/theNoob649/Brawlogy. Game Galaxy installs this package with pip, pinned to a commit of that repo (see the Game Galaxy section of the top-level README.md).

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
| `judge.py` | The AI check for answers that aren't on a list (see below). |
| `rarity.py` | Answer counts per prompt and the tier they earn. Seeded from the pack files, replaced gradually by real plays; written in batches by a background thread. |
| `rooms.py` | Multiplayer rooms: lobby (pack voting, host-only settings), rounds, reveal, Brawls (with everyone's answers and up to `BRAWL_MISSED` unsaid ones shown at `brawl_end`), Council turns and votes, Combat waves, Covens teams, scores, final podium. Also the round's "Spells of the round" podium and end-of-match awards (`compute_awards`), bots (`add_bot`, `bot_plan`; bots never count toward rarity, never host and never keep a room open), Hexes, custom prompts (no Brawls, no rarity: a spell only you cast is a Ritual) and cosmetics (`LOOKS`; the browser keeps the achievements, the room only checks the item names). |
| `daily.py` | The Daily Spell: three prompts a day picked by hashing the date (Pacific time) with each prompt id, and each browser's first score of the day, for the "better than N%" line. Scores go in the `bl_daily_scores` table next to the rarity counts. |
| `moderation.py` | Name and custom-prompt filter. |
| `web.py` | The blueprint: the game page, solo API, room API, WebSocket, QR codes. |
| `site.py` | The standalone website around the game: landing page, how to play, packs, privacy, favicon and web manifest. |
| `static/js/` | `app.js` (screens and game flow), `net.js` (WebSocket with polling fallback), `sprites.js` (all pixel art, drawn in code), `scene.js` (the animated backdrops: the neon arena, and the cozy lounge for the room lobby), `audio.js` (synthesized sound), `fx.js` (particles). |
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
= complete                      the list is every right answer: no AI check
! Name a big cat                a narrower prompt, used only for Brawls
```

The tier lines only seed rarity. Prompts need at least 5 answers. If an answer is listed twice, the first listing wins (its extra spellings are still accepted), so a prompt's own tier lines beat anything it includes.

A typo is only forgiven when it is close to exactly one answer and isn't itself an answer to some other prompt, so "Charizard" can't slip through as "Charmander". Every answer on a list counts as right, so keep the lists strict: putting evolved forms under "Name a Pokemon starter" would make all of them pass.

## Council mode

A room setting (`mode: "council"`, 3+ mages, no Brawls). Each round every mage takes one turn on the round's prompt, in an order that rotates each round:

1. `c_cast` (the room's timer): only the caster can cast; their first valid answer locks in. An answer already cast this round is refused.
2. `c_vote` (12 s, or until every voter has voted): the others vote "I know it" or "never heard of it". One vote each, no changes.
3. `c_result` (6 s, the host can skip): the share who had never heard of it sets the tier (`council_tier` in `rooms.py`: 0 -> Cantrip, up to 25% -> Minor Hex, 50% -> Enchantment, 75% -> Ritual, under 100% -> Archmagic, 100% -> One in a Brawlogy). Nobody voted -> the usual rarity. Votes are shown to everyone.

After the last turn come the usual round scores. A caster who is offline when their turn comes is skipped; one who leaves mid-turn loses the turn.

## Combat mode

A room setting (`mode: "combat"`, 2+ mages, no Brawls). One big brawl: everyone online at the start is a fighter with `COMBAT_HP` (100) health. Each round is a wave: `countdown`, then `fight` for the room's timer, on a new prompt; health carries over.

- A valid answer (not already cast by that mage this wave) becomes a **charge** at its tier (`rarity.spell`). A Cantrip charge fires the staff smack at once. Any other charge waits for a `{t: "spell", charge, kind, target}` message, where `kind` is a `COMBAT_SPELLS` index no higher than the charge's tier: 0 Staff Smack (6), 1 Mend (heal 12), 2 Arcane Bolt (14), 3 Dark Ritual (24), 4 Meteor (30, plus 10 to everyone else), 5 One in a Brawlogy (half of max health).
- The client fires the strongest attack after 3 s; the server fires any charge still unspent after `COMBAT_CHARGE_SECS` (6 s), and all of them when the wave ends.
- `{t: "target", pid}` sets a fighter's target. Without one (or once it is knocked out), spells go to the opponent with the most health.
- A fighter at 0 health is knocked out; leaving mid-fight counts as one. When one fighter (or none) is left, or after the last wave, `fight_end` (6 s, the host can skip) names the winner: the last one standing, or the most health left.
- Answers are still graded: each valid answer scores its rarity points (as in Classic, but at once) as well as charging a spell. Final ranking: survivors by health, then the knocked out, last out first. The board shows each mage's points, damage dealt, KOs and health left.
- Feed events `hit` (`sk` = spell kind, `splash`), `heal`, `ko` and `victory` drive the animations. The answer counts still go into rarity at the end of each wave.

## Campaign

A solo story map, all in the browser (`app.js`, "Campaign" section); the server only deals prompts and checks answers through the usual solo API, so nothing new is stored there. Progress lives in the save under `camp`: `xp` (every campaign point) and `nodes` (`"<region>:<0|1|g>"` -> `{stars, best, plays}`).

- Five regions, two packs each (`REGIONS`): Whispering Wilds (Animals, Food), Sunken Atlas (Geography, Science), Starlight Stage (Movies & TV, Music), Pixel Peaks (Video Games, Minecraft), Colosseum of Legends (Sports, Classics). Then the Hollow Spire (`SPIRE`), prompts from every pack.
- Each region: Stage I and Stage II (3 rounds of one pack, 3 mana; stars at `STAGE_STARS` points, 20% higher per region), then a guardian fight. Clearing a node opens the next; beating a guardian opens the next region; all five open the Spire.
- Boss fights are solo rounds in waves (25 s, 3 pages). Each cast spell hits the boss (`BOSS_DMG`: 6, Minor Hex 4 and heals you 12, 14, 24, 30, One in a Brawlogy a quarter of its health). The boss attacks on a timer (`every` seconds, `dmg`); 0 health knocks you out, and surviving every wave without a kill also loses. Stars: a win, plus one at half health left, plus one at 80%.
- The Nullmancer has three phases (at 2/3 and 1/3 health): it strikes faster, and the next waves are hexed (fog, then mirrored typing, reusing the room Hexes CSS).
- Mage level: `xpNeed(l) = 1000 + 500 (l - 1)`. A guardian win adds a bonus of 500 per region number.
- First guardian wins unlock achievements `cp-*`, which unlock wardrobe pieces (`rooms.LOOKS`): Moss Orb, Brass Trim, Encore Aura, Glitch Orb, Laurel Trim, and the Hollow Aura for the Nullmancer.

## AI answer check

The lists can't hold every right answer, so an answer that matches nothing is sent to Claude (`claude-haiku-5-5`, low effort, structured output) to judge whether it fits the prompt. An accepted answer joins the prompt's list at tier line 5 (rare) and is scored like any other; once players start giving it, real counts take over. Every verdict, yes or no, is cached in memory and in the `bl_judged` table, so each answer is judged once per prompt.

- Lookups: the check also says whether it is sure. When it might be a real answer it just doesn't know (a YouTuber, a channel, a new song), it isn't rejected on that alone: a second call with web search (`web_search_20250305`, at most 2 searches, a few seconds) looks it up and has the last word. Saved rejections made before lookups existed (`v` below 2 in `bl_judged`) are judged again.
- When an answer fizzles, the player gets one short line on why: the AI's own reason ("Breaking Bad is a drama, not a sitcom."), or, without it, one worked out from the lists ("Texas is a US state, but not a country.", "So close! Check the spelling."). Only the player who cast it sees it.
- Off unless `ANTHROPIC_API_KEY` is set (or when `BRAWLOGY_JUDGE=off`). Without it, unlisted answers are simply wrong, as before.
- Not used on prompts marked `= complete` (countries, US states, Pokemon starters, and so on), or for answers shorter than 2 characters.
- Limits: `BRAWLOGY_JUDGE_PER_HOUR` checks per hour for the whole server (default 1500), 80 per 10 minutes per player in solo, and none for a player spamming casts in a room. Past a limit an unlisted answer fizzles, and the player is told it couldn't be checked.
- Speed: one check runs at start-up to warm everything (on a small server the first check can otherwise take many seconds). The connection to the API is kept open between checks (`KEEPALIVE`), since a fresh TLS handshake is slow on a small server. Checks never block typing: while one is checked, a small spinning pill with the answer shows under the input and the player keeps casting. The answer is graded when its verdict comes back, however long that takes: a check is never failed for being slow. In solo, spells that come back during another spell's Cast/Recast choice wait their turn. An answer cast before time runs out still counts, in solo and in every room mode: the round (or Brawl, Council turn or Combat wave) holds past its end until those checks are done.
- Failures: only a real failure leaves an answer without a verdict: an API error, a try that gets no reply within `BRAWLOGY_JUDGE_TIMEOUT` seconds (default 15; a reply normally takes 1 to 3 s) four times in a row, an unreadable reply, or the hourly limit. The answer then fizzles with a reason that says the check failed ("Couldn't reach the AI check in time. That's not a wrong answer: cast it again!"), and casting it again asks again. A check gives up by itself after `judge.LIMIT` seconds (all tries plus the pauses between them, about 95 s), which is also the most a room ever holds for one.
- Connection: the check connects over IPv4 only (`BRAWLOGY_JUDGE_IPV4=off` allows IPv6), with a 5 s connect timeout and TCP keep-alive probes every 15 idle seconds. A host without working IPv6, or a firewall that silently drops idle connections, otherwise leaves every check hanging until it times out.
- Start-up: the SDK client (and every module it loads on its first request) is made on the main thread when the app starts. On Render, gunicorn loads the app before forking its worker; an import still running on another thread at that moment left its lock held forever in the worker, and every check hung. A forked worker makes its own client. The SDK is kept below 2.0 (`anthropic>=1.5,<2`).
- Status: `GET /api/judge` (under the blueprint prefix, so `/brawlogy/api/judge` on Game Galaxy) shows whether the check is on and the last checks' times and outcomes, with no answers. Slow or failed checks are also logged ("Brawlogy judge: check took ...").
- Optional: `BRAWLOGY_JUDGE_MODEL` (default `claude-haiku-5-5`), `BRAWLOGY_JUDGE_TIMEOUT` (see above). `BRAWLOGY_JUDGE_WAIT` is gone: casts always wait for the verdict.

## Prompt rotation

Solo games skip prompts the player has seen in their last 300 rounds (remembered in the browser); a room skips its own last 300 across games. When a pack runs out, the oldest half is allowed again.

# Brawlogy

Rarity-scored spellcasting trivia. Every answer is a spell, and the rarer the answer, the stronger the spell. Everyone says "dog". Who says "pangolin"?

![The Brawlogy menu](docs/menu.png)

- **Solo:** 7 rounds of Cast or Recast. Only 3 spells (the grimoire's pages) score each round. After each answer you get a hint of its power; cast it onto a page, or spend mana to dispel it and keep the page for something rarer.
- **Multiplayer rooms:** 2 to 20 mages join with a 4-letter code or a QR code. Everyone votes for the theme pack; the host sets rounds, timer and Brawls. Cast the same spell as someone else and you're both pulled into a 15-second **Brawl** on a narrower prompt. The winner steals the points.
- **Modes:** Classic, Council (take turns; the others vote on whether they know your spell), Combat (answers charge attack spells, last mage standing wins) and Covens (Sun against Moon: share a spell with your coven and you split it, share one with the other coven and you Brawl).
- **Campaign:** a solo story map of five regions and their guardians, with the Nullmancer waiting at the top of the Hollow Spire.
- **Daily Spell:** three prompts a day, the same for everyone, one try, with a streak and an emoji card to share.
- **In rooms:** a podium for the round's rarest spells (+500 to the very rarest), end-of-match awards, I'M DONE to end a round early, preset quick chat (no free text), optional Hexes for Brawl losers, custom prompts written by the host, and bots (the host can add them; a lone mage in a public room gets two).
- **Wardrobe:** achievements unlock hats, robe trims, orbs and auras.
- **Settings:** music and effects volume, screen flashes, calm mode, and hidden room codes for streams and projectors.
- **Six tiers of magic**, from Cantrip (100) to One in a Brawlogy (6,000), scored by how few players have given that answer.
- **10 theme packs**, from Classics to Minecraft, written as plain text files.
- No accounts and no ads. Saves, settings and achievements stay in the player's browser.

![A multiplayer round](docs/round.png)

## Run it locally

```
pip install -r requirements.txt
python -m brawlogy
```

Then open http://localhost:5001. To test a room on one machine, open `/play` in two browser windows.

## Tests

Browser tests drive Microsoft Edge with Playwright for Python and play each mode for real: solo, a Classic room with a Brawl (and the answers shown after it), Council, Combat, and the site's pages at desktop and phone width.

```
pip install -r requirements-dev.txt
python -m pytest
```

They take about two minutes. The server runs inside the test process with a throwaway database and a fake AI judge, so they never touch real answer counts or call the API. The fake judge accepts answers starting with "ok " and rejects the rest. Set `BRAWLOGY_TEST_BROWSER=chromium` to use Playwright's own Chromium instead of Edge (run `python -m playwright install chromium` once), and `BRAWLOGY_TEST_HEADED=1` to watch.

## Deploy on Render

Use the Blueprint (`render.yaml`), or make a **Web Service** by hand:

- **Build command:** `pip install -r requirements.txt`
- **Start command:** `gunicorn brawlogy.wsgi:app -c gunicorn.conf.py`
- **Health check path:** `/healthz`

Environment variables:

| Variable | What it's for |
|---|---|
| `BRAWLOGY_SECRET` | Any long random string. Signs solo round tokens. Without it (or `SECRET_KEY`) the key is derived from `ANTHROPIC_API_KEY`, so rounds survive restarts and deploys; with neither, every restart expires open rounds. |
| `DATABASE_URL` | A Postgres URL, so answer counts survive deploys. Without it they go to a SQLite file that Render's free tier wipes on every deploy. The game still works; rarity just falls back to the seeded values. `BRAWLOGY_DATABASE_URL` takes priority if both are set. |
| `BRAWLOGY_WS_MAX` | Optional. Live WebSocket connections allowed (default 40). Past that, players fall back to HTTP polling. |
| `GUNICORN_THREADS` | Optional. Threads in the one worker (default 160; each AI answer check holds one while it waits). |
| `BRAWLOGY_IP_FACTOR` | Optional. Spam limits count per browser; one IP address (a whole school's Wi-Fi) gets this many times a single browser's limit (default 25). |
| `BRAWLOGY_DB_PATH` | Optional. Where the SQLite file goes when there's no database URL. |

**Keeping it awake:** Render's free plan sleeps after 15 idle minutes, and the next visitor waits about 30 seconds. `.github/workflows/keep-awake.yml` pings `/healthz` every 10 minutes on weekdays from 14:00 to 23:59 UTC (US school hours), about 220 of the 750 free hours a month. Set a repository variable `BRAWLOGY_URL` if the site moves.

Rooms live in memory, so the app must run as **one** worker process. `gunicorn.conf.py` does this, with threads for concurrency. A restart ends any open rooms, and players see "room closed".

## Layout

| Path | What it is |
|---|---|
| `brawlogy/` | The game: a Flask package. `site.py` is the website, `web.py` the game blueprint, `rooms.py` multiplayer, `packs/` the theme packs. See [brawlogy/README.md](brawlogy/README.md). |
| `gunicorn.conf.py` | One worker, many threads. |
| `tools/load_test.py`, `tools/load_app.py` | A load test: many solo and room players against a server with a slow fake AI judge. See the top of each file. |
| `tools/make_icons.py` | Redraws the favicon and app icons: `python tools/make_icons.py` (needs Pillow). |

## Game Galaxy

Brawlogy is also a game on Game Galaxy (`/fun/brawlogy`). Game Galaxy installs this repo as a pip package, pinned to a commit in its `requirements.txt`, and mounts it with `brawlogy.init_app(app, url_prefix="/brawlogy", embed="gg", ...)`. `pyproject.toml` is what makes that work, so keep new package files (packs, static, templates) covered by its `package-data`.

To ship a Brawlogy change to Game Galaxy: push it here, then run `python tools/bump_brawlogy.py` in the Game Galaxy repo to pin the new commit. While working on both locally, `pip install -e ../Brawlogy` from Game Galaxy runs this folder directly.

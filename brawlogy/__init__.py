"""Brawlogy: rarity-scored spellcasting trivia.

Every answer is a spell; the rarer the answer, the stronger the spell. Solo
games add Cast or Recast (spend mana to trade a spell for a rarer one), and
multiplayer rooms add the Brawl (players who cast the same spell duel for
its points).

Two ways to run it:
  * inside Game Galaxy, mounted at /brawlogy (app.py calls init_app), and
  * as its own website: `python -m brawlogy` locally, or
    `gunicorn brawlogy.wsgi:app` in production (see README.md).
"""

from .web import bp, init_app  # noqa: F401

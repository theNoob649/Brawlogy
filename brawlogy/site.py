"""Brawlogy as its own website.

    python -m brawlogy                      # dev server on http://localhost:5001
    gunicorn brawlogy.wsgi:app -c gunicorn.conf.py   # production

The game itself is the same blueprint Game Galaxy mounts at /brawlogy; here
it sits at the root, with a landing page, how-to-play, packs and privacy
pages around it.
"""

import json
import os
from datetime import date

from flask import Flask, Response, redirect, render_template, request, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix

from . import content, rarity, web

GAME_GALAXY_URL = os.environ.get("GAME_GALAXY_URL", "https://gamegalaxy-3wrl.onrender.com/fun/brawlogy")


def create_app():
    app = Flask(__name__, static_folder=None)
    app.secret_key = os.environ.get("BRAWLOGY_SECRET") or os.environ.get("SECRET_KEY") or os.urandom(32)
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    web.init_app(app, url_prefix="", embed=None, join_path="/join/{code}")

    def page(template, **kw):
        packs = list(content.PACKS.values())
        return render_template(template, c=web.cfg(), packs=packs, tiers=rarity.TIERS,
                               prompt_count=sum(len(p.prompts) + len(p.narrow) for p in packs),
                               answer_count=sum(len(q.answers) for p in packs for q in p.prompts + p.narrow),
                               gg_url=GAME_GALAXY_URL, year=date.today().year, **kw)

    @app.route("/")
    def home():
        return page("brawlogy/site_home.html")

    @app.route("/how-to-play")
    def how_to_play():
        return page("brawlogy/site_how.html")

    @app.route("/packs")
    def packs():
        return page("brawlogy/site_packs.html")

    @app.route("/privacy")
    def privacy():
        return page("brawlogy/site_privacy.html")

    @app.route("/about")
    def about():
        return redirect("/how-to-play", 301)

    img_dir = os.path.join(os.path.dirname(__file__), "static", "img")

    @app.route("/favicon.ico")
    def favicon():
        return send_from_directory(img_dir, "favicon.ico", mimetype="image/vnd.microsoft.icon", max_age=604800)

    @app.route("/apple-touch-icon.png")
    @app.route("/apple-touch-icon-precomposed.png")
    def apple_touch_icon():
        return send_from_directory(img_dir, "apple-touch-icon.png", max_age=604800)

    @app.route("/site.webmanifest")
    def manifest():
        return Response(json.dumps({
            "name": "Brawlogy", "short_name": "Brawlogy",
            "description": "Spellcasting trivia. The rarer the answer, the stronger the spell.",
            "start_url": "/play", "scope": "/", "display": "standalone",
            "background_color": "#1A1222", "theme_color": "#1A1222",
            "icons": [
                {"src": "/assets/img/icon-192.png", "sizes": "192x192", "type": "image/png"},
                {"src": "/assets/img/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"},
                {"src": "/assets/img/icon.svg", "sizes": "any", "type": "image/svg+xml"},
            ],
        }), mimetype="application/manifest+json")

    @app.route("/robots.txt")
    def robots():
        body = "User-agent: *\nDisallow: /api/\nDisallow: /ws\nDisallow: /qr/\nDisallow: /join/\n"
        body += f"Sitemap: {request.host_url.rstrip('/')}/sitemap.xml\n"
        return Response(body, mimetype="text/plain")

    @app.route("/sitemap.xml")
    def sitemap():
        host = request.host_url.rstrip("/")
        urls = "".join(f"<url><loc>{host}{p}</loc></url>" for p in ("/", "/play", "/how-to-play", "/packs", "/privacy"))
        xml = f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>'
        return Response(xml, mimetype="application/xml")

    @app.route("/healthz")
    def healthz():
        return {"ok": True, "packs": len(content.PACKS)}

    @app.errorhandler(404)
    def not_found(_e):
        if request.path.startswith("/api/"):
            return {"ok": False, "error": "Not found."}, 404
        return page("brawlogy/site_404.html"), 404

    @app.after_request
    def headers(resp):
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        if request.path.startswith("/assets/"):
            resp.headers["Cache-Control"] = "public, max-age=604800"
        return resp

    return app

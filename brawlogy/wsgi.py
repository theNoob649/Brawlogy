"""WSGI entry point for the standalone Brawlogy site:

    gunicorn brawlogy.wsgi:app -c gunicorn.conf.py
"""

from .site import create_app

app = create_app()

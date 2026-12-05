"""Gunicorn settings for Render (and anywhere else).

Brawlogy's multiplayer rooms live in memory, so everything must run in ONE
worker process. Threads give that worker concurrency: each live room
connection (WebSocket) holds a thread, and Brawlogy only accepts sockets up
to BRAWLOGY_WS_MAX (default 40); past that, players fall back to polling.
"""
import os

bind = "0.0.0.0:" + os.environ.get("PORT", "8000")
workers = 1
worker_class = "gthread"
threads = int(os.environ.get("GUNICORN_THREADS", "64"))
timeout = 120
graceful_timeout = 20
keepalive = 5

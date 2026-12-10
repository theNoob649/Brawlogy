"""A Brawlogy app with a fake, slow AI judge, for tools/load_test.py.

Run (from the repo root, Linux/macOS):
    FAKE_DELAY=8 PORT=5050 gunicorn tools.load_app:app -c gunicorn.conf.py
"""
import os, sys, tempfile, time
os.environ.setdefault("BRAWLOGY_DB_PATH", os.path.join(tempfile.gettempdir(), "brawlogy-load.db"))
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from brawlogy import judge
judge.enabled = lambda: True
DELAY = float(os.environ.get("FAKE_DELAY", "8"))
def ask(prompt, text):
    time.sleep(DELAY)
    return (text.lower().startswith("ok "), text[3:].title(), "nope")
judge.ask = ask
from brawlogy.site import create_app
app = create_app()

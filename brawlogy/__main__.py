"""Run the standalone Brawlogy site locally: python -m brawlogy"""

import os

from .site import create_app

if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5001"))
    create_app().run(host="127.0.0.1", port=port, debug=bool(os.environ.get("FLASK_DEBUG")), threaded=True)

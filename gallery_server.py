"""
Photobooth gallery page, served on its own port (default 5173) so any PC on the network can open it:
    http://<this PC's IP>:5173

The page talks straight to the game backend (app.py, port 1336) for the photos. It shares the strip
drawing code with the game, so recolouring a photo gives exactly the same layout.

Run:  python gallery_server.py [port]
"""
import os
import sys

from flask import Flask, abort, send_from_directory

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
GALLERY_DIR = os.path.join(BASE_DIR, "gallery")
JS_DIR = os.path.join(BASE_DIR, "static", "js")
IMAGES_DIR = os.path.join(BASE_DIR, "static", "images")

# Only these files are served from the game folders
SHARED_FILES = {"strip-layout.js": JS_DIR, "qrcode.js": os.path.join(JS_DIR, "vendor")}
STRIP_ASSETS = {"11logo.png", "armylogo.png", "fusionlogo.png"}

app = Flask(__name__, static_folder=None)


@app.after_request
def no_cache(response):
    response.headers["Cache-Control"] = "no-cache"  # always pick up a new gallery version
    return response


@app.route("/")
def index():
    return send_from_directory(GALLERY_DIR, "index.html")


@app.route("/<name>")
def gallery_file(name):
    if name not in ("gallery.js", "gallery.css"):
        abort(404)
    return send_from_directory(GALLERY_DIR, name)


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(IMAGES_DIR, "favicon.png")


@app.route("/shared/<name>")
def shared(name):
    if name not in SHARED_FILES:
        abort(404)
    return send_from_directory(SHARED_FILES[name], name)


@app.route("/strip-assets/<name>")
def strip_asset(name):
    if name not in STRIP_ASSETS:
        abort(404)
    return send_from_directory(IMAGES_DIR, name)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5173
    app.run(host="0.0.0.0", port=port, debug=False, use_reloader=False)

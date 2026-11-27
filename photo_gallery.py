"""
Photo gallery backend: stores each game's photo strip in photos/ and serves it to the gallery page.

For every photo there are three files (no database):
    photo_YYYY-MM-DD_HH-MM-SS_mmm.jpg       the finished strip
    <file>.json                              {url, timestamp, name, score, total, poses, logos, bg}
    <file>.strips.json                       {stripPhotos: [original snapshots as data URLs]} for recolouring

ImgBB: the API key stays on this machine (IMGBB_API_KEY env var first, then data/imgbb_key.txt).
Browsers never see it: the game uploads through POST /imgbb/upload, the gallery through /reupload.
CORS for every origin comes from CORS(app) in app.py, so the gallery on port 5173 can call these.
"""
import base64
import binascii
import json
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

import requests
from flask import Blueprint, jsonify, request, send_file

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PHOTOS_DIR = os.path.join(BASE_DIR, "photos")
KEY_FILE = os.path.join(BASE_DIR, "data", "imgbb_key.txt")
IMGBB_URL = "https://api.imgbb.com/1/upload"
IMGBB_TIMEOUT = 30

IMAGE_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
DATA_URL_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
# Layout settings kept with each photo so the gallery can redraw it later (recolour)
LAYOUT_KEYS = ("name", "score", "total", "poses", "logos", "bg")
FILENAME_RE = re.compile(r"^photo_[0-9A-Za-z_-]+\.(jpg|jpeg|png|webp)$")

bp = Blueprint("photo_gallery", __name__)

# All disk writes go through one worker thread, so two saves never write at the same moment
_writer = ThreadPoolExecutor(max_workers=1, thread_name_prefix="photo-writer")


class GalleryError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.message, self.status = message, status


@bp.errorhandler(GalleryError)
def _gallery_error(e):
    return jsonify({"message": e.message}), e.status


# ---------- Helpers ----------

def _write_on_worker(fn):
    """Runs fn on the writer thread and waits for it, so errors still reach the caller."""
    return _writer.submit(fn).result(timeout=60)


def _write_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.replace(tmp, path)


def _write_bytes(path, data):
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, path)


def _read_json(path, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _decode_data_url(value):
    """'data:image/jpeg;base64,...' -> (bytes, extension, raw base64)."""
    if not isinstance(value, str) or not value.startswith("data:"):
        raise GalleryError("image must be a data URL")
    header, _, b64 = value.partition(",")
    mime = header[5:].split(";")[0].lower()
    if mime not in DATA_URL_TYPES or ";base64" not in header:
        raise GalleryError("image must be a base64 JPEG, PNG or WebP")
    try:
        data = base64.b64decode(b64, validate=True)
    except (binascii.Error, ValueError):
        raise GalleryError("image is not valid base64")
    if not data:
        raise GalleryError("image is empty")
    return data, DATA_URL_TYPES[mime], b64


def _photo_path(filename):
    """The image path for a filename from the URL. Rejects path tricks (400) and unknown files (404)."""
    if not filename or "/" in filename or "\\" in filename or ".." in filename or not FILENAME_RE.match(filename):
        raise GalleryError("Bad filename", 400)
    path = os.path.join(PHOTOS_DIR, filename)
    if not os.path.isfile(path):
        raise GalleryError("Photo not found", 404)
    return path


def _new_filename(timestamp_ms, ext):
    """photo_YYYY-MM-DD_HH-MM-SS_mmm.<ext> from the client's time; bumps a millisecond if taken."""
    try:
        ms = int(timestamp_ms)
    except (TypeError, ValueError):
        ms = int(time.time() * 1000)
    while True:
        moment = datetime.fromtimestamp(ms / 1000)
        name = f"photo_{moment:%Y-%m-%d_%H-%M-%S}_{ms % 1000:03d}.{ext}"
        if not any(os.path.exists(os.path.join(PHOTOS_DIR, f"{name.rsplit('.', 1)[0]}.{e}")) for e in IMAGE_EXTENSIONS):
            return name, ms
        ms += 1


# ---------- ImgBB ----------

def imgbb_key():
    key = (os.environ.get("IMGBB_API_KEY") or "").strip()
    if key:
        return key
    try:
        with open(KEY_FILE, "r", encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        return ""


def upload_to_imgbb(b64, name):
    """Uploads raw base64 to ImgBB and returns its viewer page URL (which has a download button)."""
    key = imgbb_key()
    if not key:
        raise GalleryError("No ImgBB API key set (Settings > Photo gallery)", 503)
    try:
        res = requests.post(IMGBB_URL, timeout=IMGBB_TIMEOUT,
                            files={"key": (None, key), "image": (None, b64), "name": (None, name)})
        data = res.json()
    except requests.Timeout:
        raise GalleryError("ImgBB did not answer within 30 s", 502)
    except (requests.RequestException, ValueError):
        raise GalleryError("Could not reach ImgBB", 502)
    if not data.get("success"):
        message = (data.get("error") or {}).get("message") if isinstance(data.get("error"), dict) else None
        raise GalleryError(f"ImgBB rejected the upload: {message or res.status_code}", 502)
    url = (data.get("data") or {}).get("url_viewer")
    if not url:
        raise GalleryError("ImgBB gave no viewer URL", 502)
    return url


@bp.route("/settings/imgbb", methods=["GET"])
def imgbb_status():
    return jsonify({"configured": bool(imgbb_key())})  # never the key itself


@bp.route("/settings/imgbb", methods=["POST"])
def imgbb_set_key():
    key = str((request.get_json(silent=True) or {}).get("key") or "").strip()
    if key and not re.fullmatch(r"[0-9A-Za-z]{10,100}", key):
        raise GalleryError("That doesn't look like an ImgBB API key")

    def write():
        os.makedirs(os.path.dirname(KEY_FILE), exist_ok=True)
        if key:
            _write_bytes(KEY_FILE, key.encode("utf-8"))
        elif os.path.exists(KEY_FILE):
            os.remove(KEY_FILE)
    _write_on_worker(write)
    return jsonify({"configured": bool(imgbb_key())})


@bp.route("/imgbb/upload", methods=["POST"])
def imgbb_upload():
    """The game uploads a new strip here, so its browser never needs the key."""
    body = request.get_json(silent=True) or {}
    _, _, b64 = _decode_data_url(body.get("image"))
    return jsonify({"url": upload_to_imgbb(b64, f"photo_{int(time.time() * 1000)}")})


# ---------- Photos ----------

@bp.route("/save", methods=["POST"])
def save_photo():
    body = request.get_json(silent=True) or {}
    data, ext, _ = _decode_data_url(body.get("image"))
    strips = body.get("stripPhotos") or []
    if not isinstance(strips, list) or not all(isinstance(s, str) and s.startswith("data:image/") for s in strips):
        raise GalleryError("stripPhotos must be a list of image data URLs")
    url = body.get("url") or ""
    if not isinstance(url, str):
        raise GalleryError("url must be text")
    meta_extra = {k: body[k] for k in LAYOUT_KEYS if k in body}

    def write():
        os.makedirs(PHOTOS_DIR, exist_ok=True)
        filename, ms = _new_filename(body.get("timestamp"), ext)
        path = os.path.join(PHOTOS_DIR, filename)
        _write_json(path + ".json", {"url": url, "timestamp": ms, **meta_extra})
        _write_json(path + ".strips.json", {"stripPhotos": strips})
        _write_bytes(path, data)  # last, so the gallery never lists an image without its .json
        return filename
    return jsonify({"filename": _write_on_worker(write)})


@bp.route("/photos", methods=["GET"])
def list_photos():
    photos = []
    if os.path.isdir(PHOTOS_DIR):
        for filename in os.listdir(PHOTOS_DIR):
            if not FILENAME_RE.match(filename):
                continue
            path = os.path.join(PHOTOS_DIR, filename)
            try:
                mtime = os.path.getmtime(path)
            except OSError:
                continue  # deleted while listing
            meta = _read_json(path + ".json", {})
            if not isinstance(meta, dict):
                meta = {}
            photos.append({**meta, "filename": filename, "mtime": mtime,
                           "url": meta.get("url") or "", "timestamp": meta.get("timestamp") or int(mtime * 1000)})
    photos.sort(key=lambda p: p["timestamp"], reverse=True)  # newest first (capture time, not recolour time)
    return jsonify(photos)


@bp.route("/photos/<filename>", methods=["GET"])
def get_photo_file(filename):
    response = send_file(_photo_path(filename), as_attachment=False, max_age=0)
    response.headers["Content-Disposition"] = f'inline; filename="{filename}"'
    return response


@bp.route("/photos/<filename>", methods=["DELETE"])
def delete_photo(filename):
    path = _photo_path(filename)

    def remove():
        for p in (path, path + ".json", path + ".strips.json"):
            if os.path.exists(p):
                os.remove(p)
    _write_on_worker(remove)
    return jsonify({"deleted": filename})


@bp.route("/photos/<filename>/strips", methods=["GET"])
def get_strips(filename):
    path = _photo_path(filename)
    strips = _read_json(path + ".strips.json", {}).get("stripPhotos") or []
    return jsonify({"stripPhotos": strips if isinstance(strips, list) else []})


@bp.route("/photos/<filename>/reupload", methods=["POST"])
def reupload_photo(filename):
    _photo_path(filename)
    _, _, b64 = _decode_data_url((request.get_json(silent=True) or {}).get("image"))
    return jsonify({"url": upload_to_imgbb(b64, filename.rsplit(".", 1)[0])})


@bp.route("/photos/<filename>", methods=["PUT"])
def replace_photo(filename):
    path = _photo_path(filename)
    body = request.get_json(silent=True) or {}
    data, _, _ = _decode_data_url(body.get("image"))
    new_url = body.get("url")
    if new_url is not None and not isinstance(new_url, str):
        raise GalleryError("url must be text")
    new_bg = body.get("bg")

    def write():
        _write_bytes(path, data)
        if new_url is not None or isinstance(new_bg, str):
            meta = _read_json(path + ".json", {})
            if new_url is not None:
                meta["url"] = new_url
            if isinstance(new_bg, str):
                meta["bg"] = new_bg
            _write_json(path + ".json", meta)
    _write_on_worker(write)
    return jsonify({"filename": filename, "url": new_url})

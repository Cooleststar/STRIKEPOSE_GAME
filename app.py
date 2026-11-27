import os
import json
import threading
from flask import Flask, Response, redirect, render_template, request, jsonify
from flask_cors import CORS
from flask_sock import Sock
from simple_websocket import ConnectionClosed
from lib.videoplayer import VideoPlayer, redact_url
from lib.utils import list_camera_devices, init_logger, log_info
from engine import PoseGameEngine
import camera_config
import leaderboard
import pose_demos
import photo_gallery
from engine import STRIP_LOGOS

app = Flask(__name__)
CORS(app)
sock = Sock(app)
app.register_blueprint(photo_gallery.bp)  # /save, /photos, /settings/imgbb ... for the gallery

init_logger()

# Default video size (can be changed in the settings panel while running)
videoplayer = VideoPlayer(width=1920, height=1080, fps=25)
game_engine = PoseGameEngine(videoplayer)

@app.route("/")
def index():
    """Page 1: camera selection."""
    return render_template("index.html")

@app.route("/game")
def game():
    """Page 2: full-screen video feed with the game controls and settings panel."""
    if not videoplayer.is_started():
        return redirect("/")  # no camera chosen yet
    resolution = f"{videoplayer.width}x{videoplayer.height}"
    return render_template("game.html",
                           rounds=game_engine.rounds_total,
                           countdown=game_engine.countdown_total,
                           flap_seconds=game_engine.flap_seconds,
                           flap_target=game_engine.flap_target,
                           resolution=resolution,
                           show_landmarks=game_engine.show_landmarks,
                           show_bbox=game_engine.show_bbox,
                           leaderboard_enabled=game_engine.leaderboard_enabled,
                           brainrot=game_engine.brainrot,
                           save_photos=game_engine.save_photos,
                           show_pose_demo=game_engine.show_pose_demo,
                           online_mode=game_engine.online_mode,
                           show_result_photo=game_engine.show_result_photo,
                           strip_logos=game_engine.strip_logos,
                           pose_demo_info={"pose_slugs": pose_demos.POSE_SLUGS,
                                           "instructions": pose_demos.INSTRUCTIONS},
                           max_rounds=leaderboard.MAX_SCORE,
                           all_poses=game_engine.poses,
                           selected_poses=game_engine.selected_poses)

@app.route("/settings")
def settings():
    """Settings now live in a panel on the game page."""
    return redirect("/game")

@app.route("/api/vidFeed")
def video_feed():
    return Response(game_engine.generate_video_feed(), mimetype="multipart/x-mixed-replace; boundary=frame")

@app.route("/api/game_state")
def game_state():
    return jsonify(game_engine.get_game_state())

@app.route("/api/photo/<int:index>")
def get_photo(index):
    jpeg_bytes = game_engine.get_photo(index)
    if jpeg_bytes is None:
        return "", 404
    return Response(jpeg_bytes, mimetype="image/jpeg")

@app.route("/api/start_stream", methods=["POST"])
def start_stream():
    payload = request.get_json(silent=True) or {}
    camera_id = payload.get("camera_id")
    if camera_id is not None:
        # Preset IP camera: the URL (with credentials) is built here from camera_config
        if str(camera_id) not in [str(s) for s in camera_config.CAMERA_IP_SUFFIXES]:
            return jsonify({"stream": False, "message": "Unknown camera."})
        stream_src = camera_config.build_rtsp_url(camera_id)
    else:
        stream_src = payload.get("stream_src")
    if videoplayer.is_started():
        return jsonify({"stream": False, "message": "Stream already started!"})
    if not (stream_src or "").strip():
        return jsonify({"stream": False, "message": "No camera source given."})
    videoplayer.start_stream(stream_src)

    # Wait for the first frame so connection errors (bad IP, wrong password...) reach the UI
    ready, error = videoplayer.wait_until_ready(timeout=10)
    if not ready:
        videoplayer.end_stream()
        log_info(f"Stream failed to start: {error}")
        return jsonify({"stream": False, "message": error})
    return jsonify({"stream": True, "message": "Stream started."})

@app.route("/api/stop_stream", methods=["POST"])
def stop_stream():
    if not videoplayer.is_started():
        return jsonify({"ok": False, "message": "No stream running."})
    game_engine.reset_game()
    videoplayer.end_stream()
    return jsonify({"ok": True, "message": "Stream stopped."})

@app.route("/api/start_game", methods=["POST"])
def start_game():
    if not videoplayer.is_started():
         return jsonify({"ok": False, "message": "Start camera first!"})
    game_engine.start_game()
    return jsonify({"ok": True, "message": "Game started!"})

@app.route("/api/reset_game", methods=["POST"])
def reset_game():
    game_engine.reset_game()
    return jsonify({"ok": True})

@app.route("/api/stream_status")
def stream_status():
    return jsonify({
        "is_streaming": videoplayer.is_started(),
        "stream_src": redact_url(videoplayer._current_stream_src or "")
    })

@app.route("/api/submit_settings", methods=["POST"])
def submit_settings():
    try:
        # Rounds capped so a score always fits the leaderboard's range
        rounds = max(1, min(int(request.form.get("rounds", 10)), leaderboard.MAX_SCORE))
        countdown = int(request.form.get("countdown", 5))
        # 67 round: length in seconds and reps needed to pass
        flap_seconds = max(5, min(int(request.form.get("flap_seconds", game_engine.flap_seconds)), 120))
        flap_target = max(1, min(int(request.form.get("flap_target", game_engine.flap_target)), 400))
        game_engine.update_settings(rounds, countdown, flap_seconds, flap_target)

        # Handle resolution change
        resolution = request.form.get("resolution", "")
        if resolution and "x" in resolution:
            parts = resolution.split("x")
            new_width = int(parts[0])
            new_height = int(parts[1])

            if new_width != videoplayer.width or new_height != videoplayer.height:
                videoplayer.update_resolution(new_width, new_height)
                log_info(f"Resolution updated to {new_width}x{new_height}")

        # Handle pose selection
        selected_poses = request.form.getlist("poses")
        game_engine.update_poses(selected_poses)

        # Handle visualization toggles
        show_landmarks = request.form.get("show_landmarks") == "on"
        show_bbox = request.form.get("show_bbox") == "on"
        game_engine.update_visual_settings(show_landmarks, show_bbox)
        log_info(f"Visual settings: landmarks={show_landmarks}, bbox={show_bbox}")

        game_engine.leaderboard_enabled = request.form.get("leaderboard_enabled") == "on"
        game_engine.save_photos = request.form.get("save_photos") == "on"
        game_engine.show_pose_demo = request.form.get("show_pose_demo") == "on"
        game_engine.online_mode = request.form.get("online_mode") == "on"
        game_engine.show_result_photo = request.form.get("show_result_photo") == "on"
        game_engine.strip_logos = {logo: request.form.get(f"strip_logo_{logo}") == "on" for logo in STRIP_LOGOS}

        # Brainrot mode: one switch per effect
        game_engine.brainrot = {effect: request.form.get(f"brainrot_{effect}") == "on"
                                for effect in game_engine.brainrot}
        log_info(f"Leaderboard enabled: {game_engine.leaderboard_enabled}")

        return jsonify({"message": "Settings updated"}), 200
    except Exception as e:
        log_info(f"Failed to update settings: {e}")
        return jsonify({"message": "Failed to update settings"}), 500

@app.route("/api/camera_config")
def camera_config_route():
    return jsonify(camera_config.public_config())

@app.route("/api/listCameras", methods=["GET"])
def list_cameras():
    return jsonify(list_camera_devices())

# ---------- Pose demo photos (top-right corner during each round) ----------

@app.route("/api/pose_demos")
def pose_demo_list():
    return jsonify({"available": pose_demos.available()})


# ---------- Leaderboard ----------

# Open WebSockets; every submit and admin save pushes the new top 10 to all of them
_ws_clients = set()
_ws_lock = threading.Lock()  # one send at a time, and guards _ws_clients

def broadcast_leaderboard(top):
    message = json.dumps({"topic": "leaderboard", "top": top})
    with _ws_lock:
        for ws in list(_ws_clients):
            try:
                ws.send(message)
            except Exception:
                _ws_clients.discard(ws)

@sock.route("/ws")
def websocket(ws):
    with _ws_lock:
        _ws_clients.add(ws)
    try:
        while True:
            ws.receive()  # clients don't send anything; this just waits until the socket closes
    except ConnectionClosed:
        pass
    finally:
        with _ws_lock:
            _ws_clients.discard(ws)

@app.route("/leaderboard")
def leaderboard_top():
    return jsonify({"top": leaderboard.top()})

@app.route("/leaderboard/check_name")
def leaderboard_check_name():
    return jsonify(leaderboard.name_info(request.args.get("name", "")))

@app.route("/leaderboard/submit", methods=["POST"])
def leaderboard_submit():
    if not game_engine.leaderboard_enabled:
        return jsonify({"message": "The leaderboard is turned off"}), 409
    payload = request.get_json(silent=True) or {}
    try:
        result = leaderboard.submit(payload.get("score"), payload.get("name"))
    except leaderboard.LeaderboardError as e:
        return jsonify({"message": str(e)}), 400
    broadcast_leaderboard(result["top"])
    return jsonify(result)

# Admin editor (opened from the settings panel; no password, by request)
@app.route("/leaderboard/admin/entries", methods=["POST"])
def leaderboard_admin_entries():
    return jsonify({"entries": leaderboard.all_entries()})

@app.route("/leaderboard/admin/save", methods=["POST"])
def leaderboard_admin_save():
    payload = request.get_json(silent=True) or {}
    try:
        result = leaderboard.replace_all(payload.get("entries"))
    except leaderboard.LeaderboardError as e:
        return jsonify({"message": str(e)}), 400
    broadcast_leaderboard(leaderboard.top(result["entries"]))
    return jsonify(result)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=1336, debug=True, use_reloader=False)
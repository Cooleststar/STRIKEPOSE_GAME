"""
COLLECTING POSE DATA (v2)

Records pose examples through the SAME video pipeline as the game (ffmpeg -> MediaPipe), so the
recordings match what the game sees. Works with the IP camera (RTSP/HTTP) and with local webcams.
Step-by-step instructions: DATA_COLLECTION_GUIDE.md

Every recording is saved in new_data/<date>_<time>_<person>/ as:
    frames/<pose>/<id>.jpg      clean camera frame (nothing drawn on it, not mirrored)
    landmarks/<pose>/<id>.npy   the 12 body points at the capture moment (same format as training_data)
    sequences/<pose>/<id>.npz   the body points during the last second before capture (for moving poses like 67)
    recordings.csv              one row per recording: person, pose, position, quality warning

Examples (run from the project folder):
    .venv\\Scripts\\python.exe collect_data_v2.py --person alex --source rtsp://192.168.1.68:554/Streaming/Channels/101 --user admin
    .venv\\Scripts\\python.exe collect_data_v2.py --list-cameras
    .venv\\Scripts\\python.exe collect_data_v2.py --person alex --source "camera:Integrated Camera"

Keys: SPACE start/pause | R redo last recording | F fullscreen | Q quit
"""

import argparse
import csv
import getpass
import os
import random
import re
import sys
import threading
import time
from collections import Counter, deque
from datetime import datetime
from urllib.parse import quote

import cv2
import numpy as np

from lib.utils import init_logger, list_camera_devices
from lib.videoplayer import VideoPlayer, StreamState, redact_url
from utils import initialize_pose_model, process_frame, extract_landmarks

##################
### PARAMETERS ###
##################

# Folder name (as in training_data) -> (name in the game, what to do)
POSES = {
    "stand": ("Stand", "Stand straight, arms relaxed at your sides"),
    "squat": ("Squat", "Squat down (mix deep and half squats)"),
    "X": ("X", "Arms up and out, legs wide apart: make an X"),
    "67": ("67", "Palms up, bounce hands up and down in turns - keep moving!"),
    "tpose": ("T-Pose", "Arms straight out sideways at shoulder height, legs together"),
    "other": ("Pose", "Any OTHER pose (not a T-pose) - something different every time"),
    "empty": ("Hide", "Everyone step completely out of view"),
}

# Where to stand, rotated per pose so every pose is recorded from several spots
POSITION_HINTS = ["centre", "step to your LEFT", "step to your RIGHT", "step BACK (further away)", "step CLOSER"]

SEQUENCE_SECONDS = 1.0  # movement kept before each capture (used for moving poses like 67)
REVIEW_SECONDS = 1.5    # how long each capture is shown before the next countdown
MIN_VISIBILITY = 0.5    # MediaPipe visibility below this = joint "not clearly visible"
STALE_FRAME_SECONDS = 1.0

# MediaPipe indices of the 12 body points the game uses (shoulders..wrists, hips..ankles)
BODY_LANDMARKS = list(range(11, 17)) + list(range(23, 29))

WINDOW = "Collect pose data"
CSV_FIELDS = ["id", "person", "pose", "game_name", "position", "time", "body_detected",
              "warning", "sequence_frames", "resolution", "source"]

GREEN, YELLOW, RED, WHITE, GREY = (80, 220, 80), (0, 230, 255), (60, 60, 255), (255, 255, 255), (190, 190, 190)


###############
### HELPERS ###
###############

def parse_args():
    p = argparse.ArgumentParser(
        description="Record pose examples for training/testing the STRIKE A POSE model.",
        epilog="Step-by-step instructions: DATA_COLLECTION_GUIDE.md")
    p.add_argument("--person", help="Name of the person posing, e.g. alex (letters/numbers, no spaces). "
                                    "Sessions named 'test' are for trying things out and are not used.")
    p.add_argument("--source", help="Camera: rtsp://... or http://... address, or \"camera:<name>\" for a local webcam")
    p.add_argument("--user", help="Camera username. The password is asked for when the script starts (typing is hidden)")
    p.add_argument("--poses", nargs="+", default=list(POSES), choices=list(POSES),
                   help="Poses to record (default: all). Folder names: " + " ".join(POSES))
    p.add_argument("--rounds", type=int, default=10, help="Recordings per pose (default 10)")
    p.add_argument("--countdown", type=int, default=4, help="Seconds before each capture (default 4)")
    p.add_argument("--resolution", default="1280x720", help="Same as the game's 'Video Resolution' setting (default 1280x720)")
    p.add_argument("--out", default="new_data", help="Output folder (default new_data)")
    p.add_argument("--list-cameras", action="store_true", help="List local webcams and exit")
    p.add_argument("--headless", action="store_true", help=argparse.SUPPRESS)  # testing: no window/sound, auto-start
    args = p.parse_args()

    if args.list_cameras:
        return args
    if not args.person or not args.source:
        p.error("--person and --source are required (or use --list-cameras)")
    person = re.sub(r"[^A-Za-z0-9_-]", "", args.person).lower()
    if not person:
        p.error("--person must contain letters or numbers")
    args.person = person
    if not re.fullmatch(r"\d+x\d+", args.resolution):
        p.error("--resolution must look like 1280x720")
    if args.rounds < 1 or args.countdown < 1:
        p.error("--rounds and --countdown must be at least 1")
    return args


def add_credentials(url, user, password):
    """rtsp://host/path + user/password -> rtsp://user:password@host/path (special characters escaped)"""
    scheme, sep, rest = url.partition("://")
    if not sep:
        scheme, rest = "rtsp", url
    if "@" in rest.split("/", 1)[0]:
        return f"{scheme}://{rest}"  # already has credentials
    return f"{scheme}://{quote(user, safe='')}:{quote(password, safe='')}@{rest}"


def beep(enabled, freq, ms):
    """Sound cue (Windows), so the person posing doesn't need to watch the screen."""
    if enabled and sys.platform.startswith("win"):
        import winsound
        threading.Thread(target=winsound.Beep, args=(freq, ms), daemon=True).start()


def build_queue(poses, rounds):
    """Every round records each pose once in random order (never the same pose twice in a row)."""
    queue = []
    for _ in range(rounds):
        round_poses = random.sample(poses, len(poses))
        if queue and len(round_poses) > 1 and round_poses[0] == queue[-1]:
            round_poses[0], round_poses[-1] = round_poses[-1], round_poses[0]
        queue += round_poses
    return queue


def tpose_problems(coords, aspect=16 / 9):
    """What stops 12 body points (extract_landmarks format) from being a T-pose. Empty list = looks like one.
    Distances are measured in torso lengths, so it works at any distance from the camera.
    aspect = frame width / height (points are fractions of width and height, so x is rescaled to match y)."""
    # Order: shoulders 0-1, elbows 2-3, wrists 4-5, hips 6-7, knees 8-9, ankles 10-11 (y grows downwards)
    coords = np.asarray(coords, dtype=float) * [aspect, 1.0]
    torso = np.linalg.norm((coords[0] + coords[1]) / 2 - (coords[6] + coords[7]) / 2)
    if torso < 1e-6:
        return ["body not detected properly"]
    problems = []
    for shoulder, elbow, wrist in ((0, 2, 4), (1, 3, 5)):
        level = all(abs(coords[j][1] - coords[shoulder][1]) < 0.35 * torso for j in (elbow, wrist))
        out = abs(coords[wrist][0] - coords[shoulder][0]) > 0.8 * torso
        if not (level and out):
            problems.append("arms not straight out at shoulder height")
            break
    shoulder_width = abs(coords[0][0] - coords[1][0])
    if abs(coords[10][0] - coords[11][0]) > max(1.5 * shoulder_width, 0.6 * torso):
        problems.append("legs wide apart (that looks like X)")
    return problems


def check_capture(pose, coords, results, aspect=16 / 9):
    """Returns a warning for recordings that are probably unusable ('' if it looks fine)."""
    detected = coords.any()
    if pose == "empty":
        return "Someone is still in view" if detected else ""
    if not detected:
        return "No body detected"
    visibility = [results.pose_landmarks.landmark[i].visibility for i in BODY_LANDMARKS]
    if min(visibility) < MIN_VISIBILITY:
        return "Some joints not clearly visible (feet or hands out of view?)"
    if pose == "tpose" and tpose_problems(coords, aspect):
        return "Not a T-pose: " + tpose_problems(coords, aspect)[0]
    if pose == "other" and "arms not straight out at shoulder height" not in tpose_problems(coords, aspect):
        return "Looks like a T-pose - do a different pose"
    return ""


class Session:
    """Saves recordings of one person into new_data/<date>_<time>_<person>/ and can undo the last one."""

    def __init__(self, out_dir, person, source, resolution):
        self.dir = os.path.join(out_dir, f"{datetime.now():%Y-%m-%d_%H%M}_{person}")
        self.person = person
        self.source = redact_url(source)
        self.resolution = resolution
        self.records = []  # (csv row, file paths)

    def count(self, pose):
        return sum(1 for row, _ in self.records if row["pose"] == pose)

    def save(self, pose, hint, frame_bgr, coords, sequence, times, warning):
        rec_id = f"{pose}_{self.person}_{datetime.now():%Y%m%d-%H%M%S-%f}"[:-3]
        paths = {
            "frame": os.path.join(self.dir, "frames", pose, rec_id + ".jpg"),
            "landmarks": os.path.join(self.dir, "landmarks", pose, rec_id + ".npy"),
            "sequence": os.path.join(self.dir, "sequences", pose, rec_id + ".npz"),
        }
        for path in paths.values():
            os.makedirs(os.path.dirname(path), exist_ok=True)
        cv2.imwrite(paths["frame"], frame_bgr, [cv2.IMWRITE_JPEG_QUALITY, 95])
        np.save(paths["landmarks"], coords)
        np.savez(paths["sequence"], landmarks=sequence, t=times)

        row = {"id": rec_id, "person": self.person, "pose": pose, "game_name": POSES[pose][0],
               "position": hint, "time": datetime.now().isoformat(timespec="seconds"),
               "body_detected": int(coords.any()), "warning": warning, "sequence_frames": len(sequence),
               "resolution": self.resolution, "source": self.source}
        self.records.append((row, paths))
        self._write_csv()
        return row

    def undo(self):
        """Deletes the most recent recording (files + csv row). Returns its row, or None."""
        if not self.records:
            return None
        row, paths = self.records.pop()
        for path in paths.values():
            if os.path.exists(path):
                os.remove(path)
        self._write_csv()
        return row

    def _write_csv(self):
        os.makedirs(self.dir, exist_ok=True)
        with open(os.path.join(self.dir, "recordings.csv"), "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=CSV_FIELDS)
            writer.writeheader()
            writer.writerows(row for row, _ in self.records)


#################
### RENDERING ###
#################

def put_text(img, text, org, scale, color=WHITE, thickness=2):
    """Readable text anywhere: dark outline + coloured fill."""
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, (0, 0, 0), thickness + 4, cv2.LINE_AA)
    cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, color, thickness, cv2.LINE_AA)


def darken(img, y0, y1, amount=0.6):
    img[y0:y1] = (img[y0:y1] * (1 - amount)).astype(np.uint8)


def draw_screen(img, view):
    """
    Draws the overlay onto a (mirrored) camera image.
    view keys: state, title, title_color, lines [(text, color)], countdown, status, status_color, footer
    """
    h, w = img.shape[:2]
    s = w / 1280
    top, bottom = int(180 * s), h - int(110 * s)
    darken(img, 0, top)
    darken(img, bottom, h)

    put_text(img, view["title"], (int(30 * s), int(78 * s)), 2.2 * s, view.get("title_color", WHITE), max(1, int(5 * s)))
    for i, (line, color) in enumerate(view.get("lines", [])[:2]):
        put_text(img, line, (int(32 * s), int((125 + i * 38) * s)), 0.95 * s, color, max(1, int(2 * s)))

    if view.get("countdown") is not None:
        label = str(view["countdown"])
        size = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 4.5 * s, max(1, int(11 * s)))[0]
        put_text(img, label, (w - size[0] - int(40 * s), int(150 * s)), 4.5 * s, YELLOW, max(1, int(11 * s)))

    if view.get("status"):
        put_text(img, view["status"], (int(22 * s), bottom + int(38 * s)), 0.85 * s, view.get("status_color", WHITE), max(1, int(2 * s)))
    put_text(img, view.get("footer", ""), (int(22 * s), h - int(42 * s)), 0.7 * s, WHITE, max(1, int(2 * s)))
    put_text(img, "SPACE start/pause    R redo last    F fullscreen    Q quit",
             (int(22 * s), h - int(12 * s)), 0.6 * s, GREY, 1)
    return img


#################
### EXECUTION ###
#################

def main():
    args = parse_args()
    init_logger()  # the video player logs to data/logs, like the game

    if args.list_cameras:
        cameras = list_camera_devices()
        print("Local cameras:" if cameras else "No local cameras found.")
        for cam in cameras:
            print(f'  --source "camera:{cam}"')
        return

    source = args.source
    if args.user:
        password = os.environ.get("CAMERA_PASSWORD") or getpass.getpass(f"Password for camera user '{args.user}' (typing is hidden): ")
        source = add_credentials(source, args.user, password)

    width, height = map(int, args.resolution.split("x"))
    player = VideoPlayer(width=width, height=height, fps=25)
    print(f"Connecting to {redact_url(source)} ...")
    player.start_stream(source)
    ok, error = player.wait_until_ready(timeout=15)
    if not ok:
        player.end_stream()
        sys.exit(f"Could not open the camera: {error}")
    print("Camera connected. Loading body detection...")

    pose_model = initialize_pose_model()  # same settings as the game
    session = Session(args.out, args.person, source, args.resolution)
    queue = build_queue(args.poses, args.rounds)
    total = len(queue)
    sound = not args.headless

    history = deque()  # (time, 12x2 landmarks) of recent frames
    latest = None      # most recent processed frame
    last_frame_id = 0
    state = "countdown" if args.headless else "ready"
    countdown_start = time.time()
    last_tick = None
    review_until, review_view, review_img = 0, None, None
    status, status_color = "", WHITE
    fullscreen = False
    window_open = False

    if not args.headless:
        cv2.namedWindow(WINDOW, cv2.WINDOW_NORMAL)
        cv2.resizeWindow(WINDOW, 1280, 720)

    try:
        while True:
            now = time.time()

            if player.stream_state == StreamState.FAILED or not player.streamThread.is_alive():
                print(f"\nCamera stream stopped: {player.last_error or 'unknown error'}")
                break

            # ---- Newest camera frame -> body detection ----
            with player.vid_lock.read_lock():
                frame_id, frame = player.frame_id, player.current_frame
            if frame is not None and frame_id != last_frame_id:
                last_frame_id = frame_id
                clean = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
                results, annotated = process_frame(clean.copy(), pose_model, show_landmarks=True, show_bbox=False)
                coords = extract_landmarks(results)
                latest = {"time": now, "clean": clean, "annotated": annotated, "results": results, "coords": coords}
                history.append((now, coords))
                while history and history[0][0] < now - SEQUENCE_SECONDS:
                    history.popleft()

            # ---- Keys ----
            key = -1
            if not args.headless:
                key = cv2.waitKey(5)
                key = key & 0xFF if key != -1 else -1
                if window_open and cv2.getWindowProperty(WINDOW, cv2.WND_PROP_VISIBLE) < 1:
                    break  # window closed with the X button
            else:
                time.sleep(0.005)

            if key in (ord("q"), ord("Q"), 27):
                break
            if key in (ord("f"), ord("F")):
                fullscreen = not fullscreen
                cv2.setWindowProperty(WINDOW, cv2.WND_PROP_FULLSCREEN,
                                      cv2.WINDOW_FULLSCREEN if fullscreen else cv2.WINDOW_NORMAL)
            if key == ord(" "):
                if state == "ready":
                    state, countdown_start, last_tick = "countdown", now, None
                elif state == "countdown":
                    state, status, status_color = "paused", "Paused", YELLOW
                elif state == "paused":
                    state, countdown_start, last_tick, status = "countdown", now, None, ""
            if key in (ord("r"), ord("R")) and state != "ready":
                undone = session.undo()
                if undone:
                    queue.insert(0, undone["pose"])
                    status, status_color = f"Deleted the last {undone['game_name']} recording - doing it again", YELLOW
                    state, countdown_start, last_tick = "countdown", now, None
                else:
                    status, status_color = "Nothing to redo yet", YELLOW

            # ---- Countdown and capture ----
            if state == "review" and now >= review_until:
                state = "done" if not queue else "countdown"
                countdown_start, last_tick = now, None

            if state == "countdown" and latest is not None:
                remaining = args.countdown - (now - countdown_start)
                tick = int(np.ceil(remaining))
                if remaining > 0 and tick != last_tick:
                    beep(sound, 880, 120)
                    last_tick = tick
                if remaining <= 0:
                    if now - latest["time"] > STALE_FRAME_SECONDS:
                        status, status_color = "Camera image is frozen - waiting for it to recover...", RED
                        countdown_start = now
                    else:
                        pose = queue.pop(0)
                        hint = "" if pose == "empty" else POSITION_HINTS[session.count(pose) % len(POSITION_HINTS)]
                        warning = check_capture(pose, latest["coords"], latest["results"], width / height)
                        sequence = np.array([c for _, c in history]) if history else np.zeros((0, 12, 2))
                        times = np.array([t - latest["time"] for t, _ in history])
                        row = session.save(pose, hint, latest["clean"], latest["coords"], sequence, times, warning)
                        beep(sound, 1320, 400)
                        print(f"  [{len(session.records):3d}/{total}] {row['game_name']:6s} {hint:26s} "
                              f"{'WARNING: ' + warning if warning else 'ok'}")

                        review_img = cv2.flip(latest["annotated"], 1)
                        if warning:
                            review_view = {"title": f"CHECK: {POSES[pose][0]}", "title_color": RED,
                                           "lines": [(warning, RED), ("Press R to throw it away and redo it", YELLOW)]}
                        else:
                            review_view = {"title": f"SAVED: {POSES[pose][0]}", "title_color": GREEN,
                                           "lines": [("Looks good", GREEN), ("Press R if the pose was wrong", GREY)]}
                        status = ""
                        state, review_until = "review", now + REVIEW_SECONDS

            if args.headless:
                if state == "done":
                    break
                continue

            # ---- Draw ----
            if latest is None:
                continue
            # OpenCV's font has no backslash, so show the folder with forward slashes
            footer = f"Person: {args.person}    Saved: {len(session.records)} of {total}    Folder: {session.dir.replace(os.sep, '/')}"
            if state == "review":
                img = draw_screen(review_img.copy(), dict(review_view, footer=footer, status=status, status_color=status_color))
            else:
                img = cv2.flip(latest["annotated"], 1)  # mirrored, like the game
                if state == "ready":
                    view = {"title": "READY", "title_color": GREEN,
                            "lines": [(f"{total} recordings: {', '.join(POSES[p][0] for p in args.poses)}", WHITE),
                                      ("Whole body visible, head to feet? Then press SPACE to start", YELLOW)]}
                elif state == "done":
                    view = {"title": "ALL DONE!", "title_color": GREEN,
                            "lines": [(f"{len(session.records)} recordings saved", WHITE), ("Press Q to close", YELLOW)]}
                else:
                    pose = queue[0]
                    hint = "" if pose == "empty" else POSITION_HINTS[session.count(pose) % len(POSITION_HINTS)]
                    view = {"title": f"{POSES[pose][0].upper()}   ({session.count(pose) + 1}/{args.rounds})",
                            "lines": [(POSES[pose][1], WHITE)] + ([(f"Position: {hint}", YELLOW)] if hint else []),
                            "countdown": None if state == "paused" else max(1, int(np.ceil(args.countdown - (now - countdown_start))))}
                    if state == "paused":
                        view["lines"] = [("PAUSED - press SPACE to continue", YELLOW)]
                img = draw_screen(img, dict(view, footer=footer, status=status, status_color=status_color))
            cv2.imshow(WINDOW, img)
            window_open = True

    except KeyboardInterrupt:
        pass
    finally:
        player.end_stream()
        if not args.headless:
            cv2.destroyAllWindows()

    # ---- Summary ----
    counts = Counter(row["pose"] for row, _ in session.records)
    warnings = sum(1 for row, _ in session.records if row["warning"])
    print(f"\nSaved {len(session.records)} recording(s)" + (f" in {session.dir}" if session.records else ""))
    for pose in POSES:
        if counts[pose]:
            print(f"  {POSES[pose][0]:6s} (folder '{pose}'): {counts[pose]}")
    if warnings:
        print(f"  {warnings} recording(s) have a warning - see the 'warning' column in recordings.csv")
    if queue:
        print(f"  Stopped early: {len(queue)} recording(s) were not made")


if __name__ == "__main__":
    main()

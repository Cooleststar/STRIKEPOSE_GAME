import base64
import math
import threading
import cv2
import time
import numpy as np
import random
from tensorflow.keras.models import load_model
from utils import (
    extract_landmarks, predict_pose_v2,
    normalize_landmarks, blink_screen, draw_bold_text
)
from player_tracker import PlayerTracker
from flap_counter import FlapCounter

# Pose classifier. Change MODEL_VERSION to switch models (and back):
#   1: the original model (raw landmark positions)
#   2: body-relative landmarks (train_model/train_model_v2.py), works wherever the player stands
#   3: v2 + T-Pose (train_model/train_model_v3.py)
MODEL_VERSION = 3
MODELS = {
    1: "./model/model_strike_a_pose.h5",
    2: "./model/model_strike_a_pose_v2.h5",
    3: "./model/model_strike_a_pose_v3.h5",
}
# Pose name per model output (order = the training folders, alphabetical)
LABEL_MAP_V2 = {"67": 0, "X": 1, "Hide": 2, "Pose": 3, "Squat": 4, "Stand": 5}
LABEL_MAP_V3 = {**LABEL_MAP_V2, "T-Pose": 6}

# Poses the model knows but that are never asked for as a target.
# "Pose" is the model's "none of the others" answer: it stops wrong poses from being matched to a target.
NON_TARGET_POSES = {"Pose"}

# Brainrot mode: over-the-top visual effects in the browser (static/js/brainrot.js), each one switchable in settings
BRAINROT_EFFECTS = ("burst", "shake", "streaks", "miss", "flap", "arcade")

# Logos that can go in the photo strip footer (files in static/images, see static/js/strip-layout.js)
STRIP_LOGOS = ("11", "army", "fusion")

# The "67" round. Change SIXTY_SEVEN_MODE to switch (and back):
#   "flap": a timed round where the player flaps their forearms; reps are counted (flap_counter.py)
#           and the round is passed with at least flap_target reps
#   "pose": the original static 67 pose, judged by the classifier like every other pose
SIXTY_SEVEN_MODE = "flap"
FLAP_POSE = "67"
FLAP_READY_SECONDS = 3        # "3-2-1" before the reps start counting
FLAP_ARM_COLOR = (255, 0, 0)  # BGR blue


def draw_arms(frame_bgr, landmarks):
    """Shoulder -> elbow -> wrist lines and a dot on each wrist (skips points that aren't visible)."""
    h, w = frame_bgr.shape[:2]
    thickness, radius = max(3, int(w / 150)), max(5, int(w / 100))
    visible = lambda lm: (lm.visibility or 0.0) >= 0.5
    point = lambda lm: (int(lm.x * w), int(lm.y * h))
    for shoulder, elbow, wrist in ((11, 13, 15), (12, 14, 16)):
        arm = [landmarks[shoulder], landmarks[elbow], landmarks[wrist]]
        for a, b in zip(arm, arm[1:]):
            if visible(a) and visible(b):
                cv2.line(frame_bgr, point(a), point(b), FLAP_ARM_COLOR, thickness)
        if visible(arm[2]):
            cv2.circle(frame_bgr, point(arm[2]), radius, FLAP_ARM_COLOR, -1)

class PoseGameEngine:
    def __init__(self, videoplayer):
        self.videoplayer = videoplayer
        # Detects everyone in view but follows only the main player (see player_tracker.py)
        self.player_tracker = PlayerTracker()
        self.load_classifier(MODEL_VERSION)  # sets self.label_map
        self.poses = [p for p in self.label_map if p not in NON_TARGET_POSES]  # targets shown in settings
        self.selected_poses = list(self.poses)

        # Game State
        self.is_playing = False
        self.is_game_over = False
        self.rounds_total = 10
        self.countdown_total = 5
        self.rounds_left = 10
        self.count = 5
        self.points = 0
        self.next_pose = random.choice(self.selected_poses)
        self.current_pose = None
        self.correct_pose = False
        self.incorrect_pose = False
        self.last_time_check = time.time()
        self.record_time = time.time()
        self.captured_photos = []
        self.captured_poses = []  # pose name for each photo

        # 67 round (see SIXTY_SEVEN_MODE)
        self.flap_seconds = 20      # length of the 67 round (settings)
        self.flap_target = 30       # reps needed to pass it (settings); both arms count
        self.flap_counter = FlapCounter()
        self.round_mode = "pose"    # pose | flap_ready | flap
        self.flap_ready_until = 0.0
        self.flap_end = 0.0
        self.flap_reps = 0

        # Several browser tabs each run generate_video_feed(); the game itself must step only once
        # per camera frame, or reps would be counted once per tab
        self.step_lock = threading.Lock()
        self.last_stepped_frame_id = 0

        # Visualization settings
        self.show_landmarks = True
        self.show_bbox = True

        # Off: no leaderboard on screen, no name entry, and scores are not saved to it
        self.leaderboard_enabled = True

        # Snapshot of the player on every passed round, shown in the photo row (settings)
        self.save_photos = True

        # Demo photo of the target pose in the top-right corner (settings)
        self.show_pose_demo = True

        # Photo gallery: upload each game's photo strip to ImgBB for a QR code (needs a key), and the
        # logos drawn in the strip footer
        self.online_mode = True
        self.strip_logos = {logo: True for logo in STRIP_LOGOS}
        # Show the strip + QR on the results card (off = just the score and leaderboard; still saved)
        self.show_result_photo = True

        # Brainrot mode: every effect on by default
        self.brainrot = {effect: True for effect in BRAINROT_EFFECTS}
        self.flap_wrists = []  # mirrored wrist positions during a 67 round, for the flying "6"/"7"

    def load_classifier(self, version):
        """Loads the pose classifier, its pose names and the preprocessing it was trained with, then sanity-checks it."""
        model_path = MODELS[version]
        self.feature_fn = None if version == 1 else normalize_landmarks
        self.label_map = LABEL_MAP_V3 if version == 3 else LABEL_MAP_V2
        self.classifier = load_model(model_path)
        outputs = self.classifier.output_shape[-1]
        if outputs != len(self.label_map):
            raise RuntimeError(f"{model_path} has {outputs} outputs but {len(self.label_map)} pose names")

        # Fail at startup (not mid-game) if model and preprocessing don't fit together.
        # Also warms up the model so the first round doesn't stutter.
        try:
            empty_frame_pose = predict_pose_v2(np.zeros((12, 2)), self.label_map, self.classifier, self.feature_fn)
        except Exception as e:
            raise RuntimeError(f"Pose classifier {model_path} failed its startup check: {e}") from e
        if empty_frame_pose != "Hide":
            print(f"WARNING: {model_path} predicts '{empty_frame_pose}' for an empty frame (expected 'Hide')")
        print(f"Pose classifier loaded: {model_path}")

    def update_settings(self, rounds, countdown, flap_seconds=None, flap_target=None):
        self.rounds_total = rounds
        self.countdown_total = countdown
        if flap_seconds is not None:
            self.flap_seconds = flap_seconds
        if flap_target is not None:
            self.flap_target = flap_target

    def update_poses(self, selected_poses):
        selected_poses = [p for p in (selected_poses or []) if p in self.poses]
        self.selected_poses = selected_poses if selected_poses else list(self.poses)

    def update_visual_settings(self, show_landmarks, show_bbox):
        self.show_landmarks = show_landmarks
        self.show_bbox = show_bbox

    def start_game(self):
        self.player_tracker.reset()  # lock on to whoever is the main player right now
        self.is_playing = True
        self.is_game_over = False
        self.rounds_left = self.rounds_total
        self.count = self.countdown_total
        self.points = 0
        self.next_pose = random.choice(self.selected_poses)
        self.current_pose = None
        self.correct_pose = False
        self.incorrect_pose = False
        self.last_time_check = time.time()
        self.captured_photos = []
        self.captured_poses = []  # pose name for each photo
        self.round_mode = "pose"
        self.flap_reps = 0
        self.last_stepped_frame_id = 0

    def reset_game(self):
        self.is_playing = False
        self.is_game_over = False
        self.round_mode = "pose"
        self.correct_pose = False
        self.incorrect_pose = False
        self.captured_photos = []
        self.captured_poses = []  # pose name for each photo

    def get_game_state(self):
        """Return current game state as a dict for the frontend to consume."""
        if self.is_game_over:
            state = "game_over"
        elif self.is_playing:
            state = "playing"
        else:
            state = "idle"

        return {
            "state": state,
            "rounds_left": self.rounds_left,
            "rounds_total": self.rounds_total,
            "countdown": self.count,
            "next_pose": self.next_pose,
            "points": self.points,
            "correct_pose": self.correct_pose,
            "incorrect_pose": self.incorrect_pose,
            "photo_count": len(self.captured_photos),
            "photo_poses": list(self.captured_poses),
            "online_mode": self.online_mode,
            "show_result_photo": self.show_result_photo,
            "strip_logos": self.strip_logos,
            "leaderboard_enabled": self.leaderboard_enabled,
            "round_mode": self.round_mode,
            "flap_ready_left": max(0, math.ceil(self.flap_ready_until - time.time())),
            "flap_time_left": max(0, math.ceil(self.flap_end - time.time())),
            "flap_reps": self.flap_reps,
            "flap_target": self.flap_target,
            "flap_seconds": self.flap_seconds,
            "flap_wrists": self.flap_wrists if self.round_mode == "flap" else [],
            "brainrot": self.brainrot,
            "show_pose_demo": self.show_pose_demo,
        }

    def _finish_round(self, passed, frame):
        """Scores the round for self.next_pose and moves on to the next pose."""
        self.count = self.countdown_total
        self.last_time_check = self.record_time = time.time()
        self.current_pose = self.next_pose
        self.rounds_left -= 1

        # Never the same pose twice in a row (unless only one pose is selected)
        choices = [p for p in self.selected_poses if p != self.current_pose] or self.selected_poses
        self.next_pose = random.choice(choices)

        if passed:
            self.correct_pose = True
            self.points += 1
        else:
            self.incorrect_pose = True

        # Photo for the end screen on every correct round (Hide = nobody in view, so skipped)
        if passed and self.save_photos and self.current_pose != "Hide":
            photo_bgr = cv2.flip(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR), 1)
            _, photo_buf = cv2.imencode(".jpg", photo_bgr, [cv2.IMWRITE_JPEG_QUALITY, 80])
            self.captured_photos.append(base64.b64encode(photo_buf).decode("utf-8"))
            self.captured_poses.append(self.current_pose)

    def _step_round(self, results, frame):
        """Advances the current round by one camera frame."""
        now = time.time()

        # A 67 round starts with its own 3-2-1, then counts reps for flap_seconds
        if self.round_mode == "pose" and SIXTY_SEVEN_MODE == "flap" and self.next_pose == FLAP_POSE:
            self.round_mode = "flap_ready"
            self.flap_ready_until = now + FLAP_READY_SECONDS
            self.flap_end = self.flap_ready_until + self.flap_seconds
            self.flap_reps = 0
        if self.round_mode == "flap_ready":
            if now >= self.flap_ready_until:
                self.flap_counter.reset()
                self.flap_reps = 0
                self.flap_end = now + self.flap_seconds
                self.round_mode = "flap"
            return
        if self.round_mode == "flap":
            landmarks = results.pose_landmarks.landmark if results.pose_landmarks else None
            self.flap_reps += self.flap_counter.process_frame(landmarks, now * 1000)
            # Wrists as seen on screen (the feed is mirrored), normalised 0-1
            self.flap_wrists = [[round(1 - landmarks[i].x, 3), round(landmarks[i].y, 3)] for i in (15, 16)
                                if (landmarks[i].visibility or 0) >= 0.5] if landmarks else []
            if now >= self.flap_end:
                self.round_mode = "pose"
                self._finish_round(self.flap_reps >= self.flap_target, frame)
            return

        # Normal pose round: count down, then judge the pose with the classifier
        if now - self.last_time_check >= 1:
            self.count -= 1
            self.last_time_check = now
        if self.count <= 0:
            landmark_coords = extract_landmarks(results)
            predicted_pose = predict_pose_v2(landmark_coords, self.label_map, self.classifier, self.feature_fn)
            self._finish_round(predicted_pose == self.next_pose, frame)

    def get_photo(self, index):
        if index < 0 or index >= len(self.captured_photos):
            return None
        return base64.b64decode(self.captured_photos[index])

    def generate_video_feed(self):
        last_frame_id = 0
        while True:
            if self.videoplayer.streamThread is None or not self.videoplayer.streamThread.is_alive():
                time.sleep(0.1)
                continue

            with self.videoplayer.vid_lock.read_lock():
                current_frame_id = self.videoplayer.frame_id
                frame = self.videoplayer.current_frame

            if current_frame_id <= last_frame_id or frame is None:
                time.sleep(0.005)
                continue
            last_frame_id = current_frame_id

            frame_bgr = cv2.cvtColor(frame, cv2.COLOR_RGB2BGR)
            results, frame_bgr = self.player_tracker.process_frame(
                frame_bgr,
                show_landmarks=self.show_landmarks,
                show_bbox=self.show_bbox
            )
            playing = self.is_playing and not self.is_game_over
            if playing and self.round_mode != "pose" and results.pose_landmarks:
                draw_arms(frame_bgr, results.pose_landmarks.landmark)  # before the flip, so it is mirrored too
            frame_bgr = cv2.flip(frame_bgr, 1)

            # Only the first tab to see a new camera frame steps the game (frame ids restart at 0
            # when the stream restarts, hence the second condition)
            with self.step_lock:
                last = self.last_stepped_frame_id
                step = current_frame_id > last or current_frame_id < last - 50
                if step:
                    self.last_stepped_frame_id = current_frame_id

            if playing:
                if self.rounds_left > 0:
                    if self.correct_pose:
                        frame_bgr, self.correct_pose = blink_screen(frame_bgr, 1, self.record_time, self.correct_pose)
                    elif self.incorrect_pose:
                        frame_bgr, self.incorrect_pose = blink_screen(frame_bgr, 2, self.record_time, self.incorrect_pose)
                    if step:
                        self._step_round(results, frame)

                elif self.rounds_left == 0:
                    self.is_game_over = True
                    self.is_playing = False
                    self.correct_pose = False
                    self.incorrect_pose = False

            _, buffer = cv2.imencode(".jpg", frame_bgr, [cv2.IMWRITE_JPEG_QUALITY, 75])
            yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + buffer.tobytes() + b"\r\n")
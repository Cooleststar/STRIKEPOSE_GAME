import base64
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

        # Visualization settings
        self.show_landmarks = True
        self.show_bbox = True

        # Off: no leaderboard on screen, no name entry, and scores are not saved to it
        self.leaderboard_enabled = True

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

    def update_settings(self, rounds, countdown):
        self.rounds_total = rounds
        self.countdown_total = countdown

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

    def reset_game(self):
        self.is_playing = False
        self.is_game_over = False
        self.correct_pose = False
        self.incorrect_pose = False
        self.captured_photos = []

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
            "leaderboard_enabled": self.leaderboard_enabled,
        }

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
            frame_bgr = cv2.flip(frame_bgr, 1)

            if self.is_playing and not self.is_game_over:
                if self.rounds_left > 0:
                    if self.correct_pose:
                        frame_bgr, self.correct_pose = blink_screen(frame_bgr, 1, self.record_time, self.correct_pose)
                    elif self.incorrect_pose:
                        frame_bgr, self.incorrect_pose = blink_screen(frame_bgr, 2, self.record_time, self.incorrect_pose)

                    if time.time() - self.last_time_check >= 1:
                        self.count -= 1
                        self.last_time_check = time.time()

                    if self.count == 0:
                        self.count = self.countdown_total
                        self.record_time = time.time()
                        self.current_pose = self.next_pose
                        self.rounds_left -= 1

                        # Never the same pose twice in a row (unless only one pose is selected)
                        choices = [p for p in self.selected_poses if p != self.current_pose] or self.selected_poses
                        self.next_pose = random.choice(choices)

                        landmark_coords = extract_landmarks(results)
                        predicted_pose = predict_pose_v2(landmark_coords, self.label_map, self.classifier, self.feature_fn)

                        if predicted_pose == self.current_pose:
                            self.correct_pose = True
                            self.points += 1
                        else:
                            self.incorrect_pose = True

                        # Photo for the end screen on every correct round (Hide = nobody in view, so skipped)
                        if predicted_pose == self.current_pose and self.current_pose != "Hide":
                            photo_bgr = cv2.flip(cv2.cvtColor(frame, cv2.COLOR_RGB2BGR), 1)
                            _, photo_buf = cv2.imencode(".jpg", photo_bgr, [cv2.IMWRITE_JPEG_QUALITY, 80])
                            self.captured_photos.append(base64.b64encode(photo_buf).decode("utf-8"))

                elif self.rounds_left == 0:
                    self.is_game_over = True
                    self.is_playing = False
                    self.correct_pose = False
                    self.incorrect_pose = False

            _, buffer = cv2.imencode(".jpg", frame_bgr, [cv2.IMWRITE_JPEG_QUALITY, 75])
            yield (b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + buffer.tobytes() + b"\r\n")
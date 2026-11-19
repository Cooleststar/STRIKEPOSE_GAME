"""
Locks the game on to one main player, so other people in view are ignored.

MediaPipe's classic Pose solution follows a single person and jumps to whoever is visible when
the player leaves the frame - so "Hide" failed whenever a bystander was in view.

How the PlayerTracker works:
  1. Not locked yet: search the whole frame and lock on to the biggest person nearest the centre.
  2. Locked: search only the player's zone - a full-height strip around where the player was last
     seen. Whoever is found there is the player; everyone outside the strip is ignored.
     (Searching a crop also makes the player bigger for the detector, which helps detection.)
  3. Nobody in the zone = the player is hidden. The zone stays put, so the player is found again
     when they come back up in the same place.
  4. If the player stays missing for RELOCK_AFTER seconds (e.g. they walked away), the tracker
     locks on to the best person anywhere again.
"""
import threading
import time
import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
from mediapipe.framework.formats import landmark_pb2

POSE_MODEL_PATH = "./model/pose_landmarker_lite.task"  # lite = same pose model the classifier was trained with

# Tuning (distances are fractions of the frame width/height)
VISIBILITY_MIN = 0.5        # landmarks below this visibility are ignored for the box
ZONE_MIN_HALF_WIDTH = 0.15  # the player's zone reaches at least this far left/right of their centre
ZONE_WIDTH_FACTOR = 1.0     # ...or this many box-widths, whichever is wider
# Detections shorter than this are ignored, both when choosing and when following the player.
# The detector often reports small objects as people (e.g. the top of the 3D printer: <= 0.11 tall);
# real players in all recordings are >= 0.25 tall, even squatting.
MIN_PERSON_HEIGHT = 0.15
RELOCK_AFTER = 10           # seconds missing before the tracker picks a new player anywhere
# Areas searched while choosing a player: whole frame plus overlapping strips (x_left, x_right)
LOCK_ON_STRIPS = [(0.0, 1.0), (0.0, 0.55), (0.25, 0.75), (0.45, 1.0)]

mp_pose = mp.solutions.pose
mp_drawing = mp.solutions.drawing_utils


class Person:
    """One detected person with landmarks and a box around the visible ones (normalised 0-1, full frame)."""

    def __init__(self, landmark_list):
        self.landmark_list = landmark_list  # NormalizedLandmarkList, the classic MediaPipe format
        landmarks = landmark_list.landmark
        pts = [(lm.x, lm.y) for lm in landmarks if lm.visibility > VISIBILITY_MIN] or \
              [(lm.x, lm.y) for lm in landmarks]
        xs, ys = zip(*pts)
        self.x_min, self.x_max = max(0.0, min(xs)), min(1.0, max(xs))
        self.y_min, self.y_max = max(0.0, min(ys)), min(1.0, max(ys))
        self.cx = (self.x_min + self.x_max) / 2
        self.height = self.y_max - self.y_min
        self.width = self.x_max - self.x_min


class PlayerResult:
    """Mimics the classic MediaPipe result so extract_landmarks() works unchanged:
    pose_landmarks is the player's landmarks, or None when the player is not in view."""

    def __init__(self, player):
        self.pose_landmarks = player.landmark_list if player else None


class PlayerTracker:
    def __init__(self, model_path=POSE_MODEL_PATH, max_people=4):
        # Loaded as bytes: MediaPipe resolves relative paths against its own install folder
        # once the classic Pose solution has been used in the same process.
        with open(model_path, "rb") as f:
            model_bytes = f.read()
        options = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_buffer=model_bytes),
            running_mode=vision.RunningMode.IMAGE,  # each frame on its own: the search area changes per frame
            num_poses=max_people,
            min_pose_detection_confidence=0.5,
            min_pose_presence_confidence=0.5,
        )
        self.landmarker = vision.PoseLandmarker.create_from_options(options)
        self.lock = threading.Lock()  # several browser tabs may stream at once
        self.reset()

    def reset(self):
        """Forget the current player; the next frame locks on to the best candidate."""
        self.zone = None        # (x_left, x_right) of the player's zone, normalised
        self.lost_since = None  # time the player went missing, None while visible

    def is_locked(self):
        return self.zone is not None

    def _detect(self, frame_rgb, x_left=0.0, x_right=1.0):
        """Detects people in a vertical strip of the frame; returns them in full-frame coordinates."""
        w = frame_rgb.shape[1]
        px1, px2 = int(x_left * w), int(x_right * w)
        crop = frame_rgb[:, px1:px2].copy()
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=crop)
        result = self.landmarker.detect(image)

        scale, offset = (px2 - px1) / w, px1 / w
        people = []
        for lms in result.pose_landmarks:
            proto = landmark_pb2.NormalizedLandmarkList()
            proto.landmark.extend(
                landmark_pb2.NormalizedLandmark(x=lm.x * scale + offset, y=lm.y, z=lm.z,
                                                visibility=lm.visibility or 0.0)
                for lm in lms
            )
            people.append(Person(proto))
        return people

    def _detect_everyone(self, frame_rgb):
        """The detector often finds only one of several people in a full frame, so (only while
        choosing a player) it also searches overlapping strips and merges the results."""
        people = []
        for x_left, x_right in LOCK_ON_STRIPS:
            for p in self._detect(frame_rgb, x_left, x_right):
                same = next((q for q in people if abs(q.cx - p.cx) < 0.1), None)
                if same is None:
                    people.append(p)
                elif p.height > same.height:
                    people[people.index(same)] = p
        return people

    @staticmethod
    def _best_candidate(people):
        """Biggest person closest to the middle of the frame."""
        eligible = [p for p in people if p.height >= MIN_PERSON_HEIGHT]
        if not eligible:
            return None
        return max(eligible, key=lambda p: p.height - 0.5 * abs(p.cx - 0.5))

    @staticmethod
    def _zone_around(person):
        half = max(ZONE_MIN_HALF_WIDTH, person.width * ZONE_WIDTH_FACTOR)
        return max(0.0, person.cx - half), min(1.0, person.cx + half)

    def find_player(self, frame_rgb):
        """Returns the player in this frame, or None if they are not in view."""
        relock = self.lost_since is not None and time.time() - self.lost_since > RELOCK_AFTER
        if self.zone is None or relock:
            player = self._best_candidate(self._detect_everyone(frame_rgb))
        else:
            x_left, x_right = self.zone
            centre = (x_left + x_right) / 2
            in_zone = [p for p in self._detect(frame_rgb, x_left, x_right)
                       if x_left <= p.cx <= x_right and p.height >= MIN_PERSON_HEIGHT]
            player = min(in_zone, key=lambda p: abs(p.cx - centre)) if in_zone else None

        if player is not None:
            self.zone = self._zone_around(player)
            self.lost_since = None
        elif self.zone is not None and self.lost_since is None:
            self.lost_since = time.time()
        return player

    def process_frame(self, frame_bgr, show_landmarks=False, show_bbox=True):
        """Finds the player and draws them. Returns (PlayerResult, frame)."""
        frame_rgb = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2RGB)
        with self.lock:
            player = self.find_player(frame_rgb)

        h, w = frame_bgr.shape[:2]
        if player is not None:
            if show_landmarks:
                mp_drawing.draw_landmarks(
                    frame_bgr,
                    player.landmark_list,
                    mp_pose.POSE_CONNECTIONS,
                    landmark_drawing_spec=mp_drawing.DrawingSpec(color=(255, 255, 255), thickness=4, circle_radius=5),
                    connection_drawing_spec=mp_drawing.DrawingSpec(color=(255, 0, 0), thickness=15, circle_radius=5),
                )
            if show_bbox:
                padding = 30
                x1 = max(0, int(player.x_min * w) - padding)
                y1 = max(0, int(player.y_min * h) - padding)
                x2 = min(w, int(player.x_max * w) + padding)
                y2 = min(h, int(player.y_max * h) + padding)
                cv2.rectangle(frame_bgr, (x1, y1), (x2, y2), (0, 255, 0), 3)

        return PlayerResult(player), frame_bgr

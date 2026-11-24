"""
Rep counter for the "67" round: counts forearm flaps, separately for the left and right arm.

Fed one frame at a time with the player's 33 MediaPipe landmarks (x, y normalised 0-1, y grows downward,
visibility 0-1). Each arm scores a point when its wrist turns from moving down to moving up after a big
enough stroke, while the elbow stays fairly still (a real flap pivots the forearm around the elbow;
swaying, walking or swinging the whole arm moves the elbow too).

Tuning:
  - too hard to score       -> lower MIN_REL_AMPLITUDE
  - random movement scores  -> raise MIN_REL_AMPLITUDE, or lower MAX_ELBOW_TRAVEL_RATIO toward 0.4
  - COOLDOWN_MS = 200 caps the score at about 5 reps per second per arm
"""
SMOOTHING_ALPHA = 0.35         # EMA weight of the newest sample
NOISE_DEADBAND = 0.0005        # smoothed wrist moves smaller than this are ignored
MIN_REL_AMPLITUDE = 0.05       # minimum stroke, as a fraction of torso height
COOLDOWN_MS = 200              # per arm
MAX_ELBOW_TRAVEL_RATIO = 0.6   # elbow travel / wrist stroke allowed during a stroke
MIN_VISIBILITY = 0.5
MIN_BODY_SCALE = 0.02

# MediaPipe landmark indices
L_SHOULDER, R_SHOULDER = 11, 12
L_ELBOW, R_ELBOW = 13, 14
L_WRIST, R_WRIST = 15, 16
L_HIP, R_HIP = 23, 24


def _visibility(lm):
    return getattr(lm, "visibility", 1.0) or 0.0


class _Arm:
    def __init__(self, wrist, elbow):
        self.wrist_index, self.elbow_index = wrist, elbow
        self.reset()

    def reset(self):
        self.wrist_y = None             # smoothed wrist y
        self.elbow_y = None             # smoothed elbow y, None = unknown
        self.direction = None           # "up" | "down"
        self.extreme_y = None           # wrist y at the last direction change
        self.stroke_start_elbow = None  # elbow y at the last direction change
        self.last_rep_ms = None

    def step(self, landmarks, body_scale, now_ms):
        """Points (0 or 1) for this arm in this frame."""
        wrist, elbow = landmarks[self.wrist_index], landmarks[self.elbow_index]
        if _visibility(wrist) < MIN_VISIBILITY:
            return 0

        if _visibility(elbow) >= MIN_VISIBILITY:
            self.elbow_y = elbow.y if self.elbow_y is None else \
                SMOOTHING_ALPHA * elbow.y + (1 - SMOOTHING_ALPHA) * self.elbow_y
        else:
            self.elbow_y = None  # don't keep a stale position

        if self.wrist_y is None:  # first sample
            self.wrist_y = self.extreme_y = wrist.y
            self.stroke_start_elbow = self.elbow_y
            return 0
        prev = self.wrist_y
        s = self.wrist_y = SMOOTHING_ALPHA * wrist.y + (1 - SMOOTHING_ALPHA) * prev

        delta = s - prev
        if abs(delta) < NOISE_DEADBAND:
            return 0
        direction = "up" if delta < 0 else "down"
        if direction == self.direction:
            return 0

        previous_direction = self.direction
        self.direction = direction
        amplitude = abs(s - self.extreme_y)
        stroke_start_elbow = self.stroke_start_elbow
        self.extreme_y = s
        self.stroke_start_elbow = self.elbow_y

        if previous_direction != "down" or direction != "up":
            return 0  # only the upward half counts, so a flap isn't counted twice
        if self.last_rep_ms is not None and now_ms - self.last_rep_ms < COOLDOWN_MS:
            return 0
        if amplitude / body_scale < MIN_REL_AMPLITUDE:
            return 0
        if self.elbow_y is not None and stroke_start_elbow is not None:
            if abs(self.elbow_y - stroke_start_elbow) / amplitude > MAX_ELBOW_TRAVEL_RATIO:
                return 0  # whole arm moved: not a flap
        self.last_rep_ms = now_ms
        return 1


class FlapCounter:
    def __init__(self):
        self.arms = [_Arm(L_WRIST, L_ELBOW), _Arm(R_WRIST, R_ELBOW)]

    def reset(self):
        """Call at the start of every round."""
        for arm in self.arms:
            arm.reset()

    def process_frame(self, landmarks, now_ms):
        """landmarks: the 33 landmarks of the player, or None. Returns the points scored this frame."""
        if landmarks is None or len(landmarks) < 25:
            return 0
        ls, rs, lh, rh = (landmarks[i] for i in (L_SHOULDER, R_SHOULDER, L_HIP, R_HIP))
        if _visibility(ls) < MIN_VISIBILITY or _visibility(rs) < MIN_VISIBILITY:
            return 0
        body_scale = abs((lh.y + rh.y) / 2 - (ls.y + rs.y) / 2)
        if body_scale <= MIN_BODY_SCALE:
            return 0
        return sum(arm.step(landmarks, body_scale, now_ms) for arm in self.arms)

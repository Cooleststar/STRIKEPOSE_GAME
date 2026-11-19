"""
Trains the v3 pose classifier: v2 (train_model_v2.py) plus the new T-Pose.

Same network and body-relative features as v2. Adds:
  - the 'tpose' folder (T-Pose, model output 6),
  - balanced class weights (T-Pose has fewer examples than the other poses),
  - a fair test per person: for every person recorded with collect_data_v2.py, a model is trained
    WITHOUT that person and tested on them, scored with the game's own rules (utils.predict_pose_v2).

Steps:
    .venv\\Scripts\\python.exe train_model\\import_new_data.py   (copy new recordings into training_data)
    .venv\\Scripts\\python.exe train_model\\train_model_v3.py

Output: model/model_strike_a_pose_v3.h5 (v1 and v2 models are not touched)
"""
import glob
import os
import re
import sys
from collections import Counter

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import tensorflow as tf
from utils import normalize_landmarks, predict_pose_v2

TRAIN_DIR = os.path.join(HERE, "training_data", "landmarks")
TEST_DIR = os.path.join(HERE, "test_data", "landmarks")
OUTPUT = os.path.join(ROOT, "model", "model_strike_a_pose_v3.h5")

# Folder name per model output, alphabetical. MUST match LABEL_MAP_V3 in engine.py
LABEL_ORDER = ["67", "X", "empty", "other", "squat", "stand", "tpose"]
GAME_NAMES = ["67", "X", "Hide", "Pose", "Squat", "Stand", "T-Pose"]

MIRROR = [1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10]  # swap left/right landmarks
SEED = 100
AUGMENTED_COPIES = 10
EPOCHS = 40
BATCH_SIZE = 32

# collect_data_v2.py file names: <pose>_<person>_<YYYYMMDD-HHMMSS-mmm>.npy. Older files have no person.
PERSON_PATTERN = re.compile(r"_([A-Za-z0-9-]+)_\d{8}-\d{6}-\d{3}\.npy$")


def person_of(path):
    match = PERSON_PATTERN.search(os.path.basename(path))
    return match.group(1) if match else "old recordings"


def load_landmarks(folder):
    X, y, people = [], [], []
    for code, label in enumerate(LABEL_ORDER):
        files = sorted(glob.glob(os.path.join(folder, label, "*.npy")))
        X += [np.load(f) for f in files]
        y += [code] * len(files)
        people += [person_of(f) for f in files]
    return np.array(X), np.array(y), np.array(people)


def augment(coords, rng):
    """Random mirror image + small landmark jitter. 'No person' samples (all zeros) are kept as is."""
    if not coords.any():
        return coords.copy()
    coords = coords.copy()
    if rng.random() < 0.5:
        coords = coords[MIRROR]
        coords[:, 0] = 1 - coords[:, 0]
    return coords + rng.normal(0, 0.006, coords.shape)


def to_features(X):
    return np.array([normalize_landmarks(c).reshape(-1) for c in X])


def train(X, y, verbose=0):
    tf.keras.utils.set_random_seed(SEED)
    rng = np.random.default_rng(SEED)
    X_aug = np.concatenate([X] + [np.array([augment(c, rng) for c in X]) for _ in range(AUGMENTED_COPIES)])
    y_aug = np.concatenate([y] * (AUGMENTED_COPIES + 1))

    counts = Counter(y.tolist())
    class_weight = {c: len(y) / (len(LABEL_ORDER) * counts[c]) for c in counts}

    model = tf.keras.Sequential([
        tf.keras.layers.Dense(64, activation="relu", input_shape=(24,)),
        tf.keras.layers.Dropout(0.1),
        tf.keras.layers.Dense(32, activation="relu"),
        tf.keras.layers.Dropout(0.1),
        tf.keras.layers.Dense(len(LABEL_ORDER), activation="softmax"),
    ])
    model.compile(optimizer="adam", loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    model.fit(to_features(X_aug), y_aug, epochs=EPOCHS, batch_size=BATCH_SIZE,
              class_weight=class_weight, verbose=verbose)
    return model


class _Fixed:
    """Lets utils.predict_pose_v2 (the game's scoring rules) run on probabilities computed in one batch."""
    def __init__(self, probs):
        self.probs = probs

    def predict(self, _):
        return self.probs[None, :]


def report(model, X, y, title):
    """Prints how often the game would score each pose, and what it saw instead when it didn't."""
    probs = model.predict(to_features(X), verbose=0)
    label_map = {name: i for i, name in enumerate(GAME_NAMES)}
    game = np.array([label_map[predict_pose_v2(X[i], label_map, _Fixed(probs[i]))] for i in range(len(X))])
    print(f"\n{title}: game would score {(game == y).mean():.0%} of {len(y)}")
    for code, name in enumerate(GAME_NAMES):
        mask = y == code
        if mask.any():
            wrong = Counter(GAME_NAMES[g] for g in game[mask] if g != code)
            extra = ("   missed as: " + ", ".join(f"{k} {v}" for k, v in wrong.most_common())) if wrong else ""
            print(f"  {name:7s} {(game[mask] == code).mean():5.0%}  ({(game[mask] == code).sum()}/{mask.sum()}){extra}")
    return game


def main():
    folders = sorted(d for d in os.listdir(TRAIN_DIR) if os.path.isdir(os.path.join(TRAIN_DIR, d)))
    if folders != LABEL_ORDER:
        sys.exit(f"Training folders {folders} do not match LABEL_ORDER {LABEL_ORDER}. "
                 "Update LABEL_ORDER here and LABEL_MAP_V3 in engine.py together.")

    X, y, people = load_landmarks(TRAIN_DIR)
    print(f"Loaded {len(X)} training samples:",
          {label: int((y == i).sum()) for i, label in enumerate(LABEL_ORDER)})
    print("People:", dict(Counter(people.tolist())))

    # 1. Fair test: leave each recorded person out, train on everyone else, test on them
    new_people = sorted(set(people) - {"old recordings"})
    for person in new_people:
        held_out = people == person
        model = train(X[~held_out], y[~held_out])
        report(model, X[held_out], y[held_out], f"Trained WITHOUT {person}, tested on {person}")

    # 2. Final model on everyone
    print("\nTraining the final model on all training data...")
    model = train(X, y, verbose=2)

    X_test, y_test, _ = load_landmarks(TEST_DIR)
    if len(X_test):
        report(model, X_test, y_test, "Final model on test_data (old test person)")

    model.save(OUTPUT)
    print(f"\nSaved {OUTPUT}")


if __name__ == "__main__":
    main()

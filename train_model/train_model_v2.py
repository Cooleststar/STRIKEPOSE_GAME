"""
Trains the v2 pose classifier.

Same network as train_model.ipynb, but trained on body-relative landmarks (utils.normalize_landmarks)
with mirror + jitter augmentation, so it does not depend on where the player stands or how far
away the camera is.

Run from the project folder:
    .venv\\Scripts\\python.exe train_model\\train_model_v2.py

Output: model/model_strike_a_pose_v2.h5 (the original model/model_strike_a_pose.h5 is not touched)
"""
import glob
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, ROOT)

import tensorflow as tf
from utils import normalize_landmarks

TRAIN_DIR = os.path.join(HERE, "training_data", "landmarks")
TEST_DIR = os.path.join(HERE, "test_data", "landmarks")
OUTPUT = os.path.join(ROOT, "model", "model_strike_a_pose_v2.h5")

# Folder name per model output. MUST match the order of label_map in engine.py:
# {"67": 0, "X": 1, "Hide": 2, "Pose": 3, "Squat": 4, "Stand": 5}
LABEL_ORDER = ["67", "X", "empty", "other", "squat", "stand"]

# Mirror image: swap left/right landmarks (shoulders, elbows, wrists, hips, knees, ankles)
MIRROR = [1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10]

SEED = 100
AUGMENTED_COPIES = 10
EPOCHS = 40
BATCH_SIZE = 32


def load_landmarks(folder):
    X, y = [], []
    for code, label in enumerate(LABEL_ORDER):
        files = sorted(glob.glob(os.path.join(folder, label, "*.npy")))
        X += [np.load(f) for f in files]
        y += [code] * len(files)
    return np.array(X), np.array(y)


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


def main():
    # Pose folders must be the ones the game expects (alphabetical, as in train_model.ipynb)
    folders = sorted(d for d in os.listdir(TRAIN_DIR) if os.path.isdir(os.path.join(TRAIN_DIR, d)))
    if folders != LABEL_ORDER:
        sys.exit(f"Training folders {folders} do not match LABEL_ORDER {LABEL_ORDER}. "
                 "Update LABEL_ORDER here and label_map in engine.py together.")

    tf.keras.utils.set_random_seed(SEED)
    rng = np.random.default_rng(SEED)

    X, y = load_landmarks(TRAIN_DIR)
    print(f"Loaded {len(X)} training samples:",
          {label: int((y == i).sum()) for i, label in enumerate(LABEL_ORDER)})

    X_aug = np.concatenate([X] + [np.array([augment(c, rng) for c in X]) for _ in range(AUGMENTED_COPIES)])
    y_aug = np.concatenate([y] * (AUGMENTED_COPIES + 1))

    model = tf.keras.Sequential([
        tf.keras.layers.Dense(64, activation="relu", input_shape=(24,)),
        tf.keras.layers.Dropout(0.1),
        tf.keras.layers.Dense(32, activation="relu"),
        tf.keras.layers.Dropout(0.1),
        tf.keras.layers.Dense(len(LABEL_ORDER), activation="softmax"),
    ])
    model.compile(optimizer="adam", loss="sparse_categorical_crossentropy", metrics=["accuracy"])
    model.fit(to_features(X_aug), y_aug, epochs=EPOCHS, batch_size=BATCH_SIZE, verbose=2)

    # Held-out test set (uses the same label order as training, so classes line up)
    X_test, y_test = load_landmarks(TEST_DIR)
    if len(X_test):
        pred = model.predict(to_features(X_test), verbose=0).argmax(axis=1)
        print(f"\nTest accuracy: {(pred == y_test).mean():.1%} on {len(X_test)} samples")
        for i, label in enumerate(LABEL_ORDER):
            mask = y_test == i
            if mask.any():
                print(f"  {label:6s} {(pred[mask] == i).mean():6.1%}  ({mask.sum()} samples)")

    model.save(OUTPUT)
    print(f"\nSaved {OUTPUT}")


if __name__ == "__main__":
    main()

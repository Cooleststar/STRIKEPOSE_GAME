"""
Copies recordings from new_data/ (made with collect_data_v2.py) into train_model/training_data/landmarks/,
where train_model_v3.py and train_model.ipynb read them.

- Sessions named 'test' are skipped (practice runs).
- Recordings listed in excluded_recordings.txt are skipped (wrong pose, hidden joints, ...).
- Files already copied are left alone, so it is safe to run again after every new recording session.
- new_data/ itself is never changed.

Run from the project folder:
    .venv\\Scripts\\python.exe train_model\\import_new_data.py
"""
import glob
import os
import shutil
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
NEW_DATA = os.path.join(ROOT, "new_data")
TRAIN_DIR = os.path.join(HERE, "training_data", "landmarks")
EXCLUDED_FILE = os.path.join(HERE, "excluded_recordings.txt")


def read_excluded():
    excluded = set()
    with open(EXCLUDED_FILE, encoding="utf-8") as f:
        for line in f:
            rec_id = line.split("#")[0].strip()
            if rec_id:
                excluded.add(rec_id)
    return excluded


def main():
    excluded = read_excluded()
    copied, skipped, already = Counter(), Counter(), 0
    for session in sorted(glob.glob(os.path.join(NEW_DATA, "*"))):
        person = os.path.basename(session).split("_", 2)[-1]
        if person == "test" or not os.path.isdir(session):
            continue
        for src in sorted(glob.glob(os.path.join(session, "landmarks", "*", "*.npy"))):
            pose = os.path.basename(os.path.dirname(src))
            rec_id = os.path.basename(src)[:-4]
            if rec_id in excluded:
                skipped[person] += 1
                continue
            dst = os.path.join(TRAIN_DIR, pose, os.path.basename(src))
            if os.path.exists(dst):
                already += 1
                continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(src, dst)
            copied[(person, pose)] += 1

    for (person, pose), n in sorted(copied.items()):
        print(f"  copied {n:3d}  {person:10s} {pose}")
    print(f"Copied {sum(copied.values())}, already there {already}, "
          f"skipped (excluded_recordings.txt) {sum(skipped.values())} {dict(skipped)}")


if __name__ == "__main__":
    main()

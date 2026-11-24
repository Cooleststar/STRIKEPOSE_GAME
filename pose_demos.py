"""
Pose demonstration photos, shown in the top-right corner during each round.

To add or change one, put an image in static/pose_demos/ named after the pose:
    x, stand, tpose, squat     one photo each
    67_up, 67_down             the 67 card switches between these two, so it looks like flapping
e.g. static/pose_demos/squat.jpg (.jpg, .jpeg, .png or .webp). A portrait photo of just the person works best,
mirrored like the game screen. Refresh the game page to pick up new photos.
A pose without a photo (and Hide, which never has one) shows a drawn card with an instruction instead.
The folder is kept off GitHub (.gitignore): the photos are of people.
"""
import os

DEMO_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "pose_demos")
EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")

SLUGS = ("x", "stand", "tpose", "squat", "67_up", "67_down")
# Game pose name -> its demo photo(s)
POSE_SLUGS = {"X": ["x"], "Stand": ["stand"], "T-Pose": ["tpose"], "Squat": ["squat"], "67": ["67_up", "67_down"]}
# One-line instructions for the drawn card shown when a photo is missing (and for Hide)
INSTRUCTIONS = {
    "X": "Arms up and out, legs wide apart: make an X",
    "Stand": "Stand straight, arms relaxed at your sides",
    "Squat": "Squat down",
    "T-Pose": "Arms straight out sideways at shoulder height, legs together",
    "67": "Flap your forearms up and down, fast!",
    "Hide": "Get out of view!",
}


def available():
    """{slug: "file name?v=version"} for every photo in the folder (the version changes when a file is replaced)."""
    found = {}
    for slug in SLUGS:
        for ext in EXTENSIONS:
            path = os.path.join(DEMO_DIR, slug + ext)
            if os.path.exists(path):
                found[slug] = f"{slug}{ext}?v={int(os.path.getmtime(path))}"
                break
    return found

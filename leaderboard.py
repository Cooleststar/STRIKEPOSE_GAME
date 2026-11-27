"""
Leaderboard: one entry per player name holding that player's BEST score, saved in a local JSON file.

Entries look like {"name": "Alice", "score": 7, "ts": 1763460000} (ts = unix seconds when the score was set).
Names are matched by name_key(): trimmed and lowercased, so "Alice", " alice " and "ALICE" are one player.
"""
import json
import math
import os
import threading
import time

LEADERBOARD_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data", "leaderboard.json")
MAX_NAME_LENGTH = 20
MAX_SCORE = 400       # sanity limit; the rounds setting can't go above it either
MAX_ENTRIES = 100     # entries kept, best first
TOP_COUNT = 10        # entries shown on screen
DEFAULT_NAME = "Anonymous"

# Every read-modify-write holds this, so two saves at the same moment can't overwrite each other
_lock = threading.Lock()


class LeaderboardError(ValueError):
    """Bad input; the message is shown to the user as-is."""


def name_key(name):
    return (name or "").strip().lower()


def clean_name(name):
    return (name or "").strip()[:MAX_NAME_LENGTH]


def _valid_score(value):
    """The score as an int, or None if it isn't a whole number (booleans don't count)."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, float) and not (math.isfinite(value) and value.is_integer()):
        return None
    return int(value)


def _in_range(score):
    return 0 <= score <= MAX_SCORE


def _sorted(entries):
    """Best score first; for equal scores whoever set it first ranks higher. Trimmed to MAX_ENTRIES."""
    return sorted(entries, key=lambda e: (-e["score"], e["ts"]))[:MAX_ENTRIES]


def _load():
    """The saved entries. A missing or corrupt file (or bad rows in it) counts as an empty board."""
    try:
        with open(LEADERBOARD_FILE, "r", encoding="utf-8") as f:
            raw = json.load(f)
    except (OSError, ValueError):
        return []
    if not isinstance(raw, list):
        return []
    entries, seen = [], set()
    for row in raw:
        if not isinstance(row, dict) or not isinstance(row.get("name"), str):
            continue
        name, score, ts = clean_name(row["name"]), _valid_score(row.get("score")), _valid_score(row.get("ts"))
        if not name or score is None or not _in_range(score) or name_key(name) in seen:
            continue
        seen.add(name_key(name))
        entries.append({"name": name, "score": score, "ts": ts if ts is not None else 0})
    return _sorted(entries)


def _save(entries):
    os.makedirs(os.path.dirname(LEADERBOARD_FILE), exist_ok=True)
    tmp = LEADERBOARD_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=2)
    os.replace(tmp, LEADERBOARD_FILE)  # all-or-nothing: a crash mid-write can't corrupt the board


def top(entries=None):
    if entries is None:
        with _lock:
            entries = _load()
    return entries[:TOP_COUNT]


def all_entries():
    with _lock:
        return _load()


def is_name_available(name):
    key = name_key(name)
    if not key:
        return False
    return all(name_key(e["name"]) != key for e in all_entries())


SUGGESTION_ENDINGS = ("_67", "_x", "_pro", "_goat")


def suggest_names(name, taken_keys, count=3):
    """Up to `count` free names based on `name`: name2, name3, ... then name_67, name_x, ...
    Each is cut so the result still fits in MAX_NAME_LENGTH."""
    base = clean_name(name)
    if not base:
        return []

    def fit(ending):
        return base[:MAX_NAME_LENGTH - len(ending)].rstrip() + ending

    candidates = [fit(str(n)) for n in range(2, 10)]
    candidates[2:2] = [fit(e) for e in SUGGESTION_ENDINGS]  # name2, name3, then the fun ones, then name4...
    picks, used = [], set(taken_keys)
    for c in candidates:
        if name_key(c) not in used:
            picks.append(c)
            used.add(name_key(c))
            if len(picks) == count:
                break
    return picks


def name_info(name):
    """For the name screen. A free name gives {"available": True}. A taken one also gives the stored
    spelling, that player's best score and a few free names to pick instead."""
    key = name_key(name)
    if not key:
        return {"available": False}
    entries = all_entries()
    entry = next((e for e in entries if name_key(e["name"]) == key), None)
    if entry is None:
        return {"available": True}
    return {
        "available": False,
        "name": entry["name"],
        "best": entry["score"],
        "suggestions": suggest_names(entry["name"], {name_key(e["name"]) for e in entries}),
    }


def submit(score, name):
    """Records a round. Never rejects a known name: it raises that player's best if this score is higher."""
    score = _valid_score(score)
    if score is None or not _in_range(score):
        raise LeaderboardError(f"Score must be a whole number from 0 to {MAX_SCORE}")
    name = clean_name(name) or DEFAULT_NAME
    key = name_key(name)

    with _lock:
        entries = _load()
        entry = next((e for e in entries if name_key(e["name"]) == key), None)
        is_new_best = entry is None or score > entry["score"]
        if entry is None:
            entry = {"name": name, "score": score, "ts": int(time.time())}
            entries.append(entry)
        elif is_new_best:
            entry["score"], entry["ts"] = score, int(time.time())
        entries = _sorted(entries)
        _save(entries)

    rank = next((i + 1 for i, e in enumerate(entries) if name_key(e["name"]) == key), None)
    return {
        "score": score,
        "best": entry["score"],
        "isNewBest": is_new_best,
        "rank": rank,           # None only if the entry fell off the end of a full board
        "total": len(entries),
        "top": top(entries),
    }


def replace_all(rows):
    """Admin save: replaces the whole board. Rejects bad input with a readable LeaderboardError."""
    if not isinstance(rows, list):
        raise LeaderboardError("Entries must be a list")
    now = int(time.time())
    entries, seen = [], set()
    for i, row in enumerate(rows, start=1):
        if not isinstance(row, dict):
            raise LeaderboardError(f"Entry {i} needs a name")
        name = clean_name(row.get("name") if isinstance(row.get("name"), str) else "")
        if not name:
            raise LeaderboardError(f"Entry {i} needs a name")
        score = _valid_score(row.get("score"))
        if score is None:
            raise LeaderboardError(f'"{name}" has an invalid score')
        if not _in_range(score):
            raise LeaderboardError(f'"{name}"\'s score is out of range')
        if name_key(name) in seen:
            raise LeaderboardError(f'Duplicate name: "{name}"')
        seen.add(name_key(name))
        ts = _valid_score(row.get("ts"))
        entries.append({"name": name, "score": score, "ts": ts if ts is not None and ts > 0 else now})

    saved = _sorted(entries)
    with _lock:
        _save(saved)
    return {"entries": saved, "truncated": len(saved) < len(entries)}

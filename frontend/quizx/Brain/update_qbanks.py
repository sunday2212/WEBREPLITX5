#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_qbanks.py - Brain folder auto-updater
=============================================

Scans every Q-bank folder inside the "Brain" folder and automatically updates:
  1. file-manifest.json      -> list of JSON files for every content folder
  2. website_metadata.json   -> folder tree + Questions / Articles / Items counts

Safe by design:
  * Existing entries are NEVER re-ordered or renamed (old links/bookmarks keep working).
  * New folders / files are ADDED; files deleted from disk are REMOVED from the manifest.
  * Folder / category counts are recalculated automatically.
  * Files are written safely (temp file + rename); use --backup for .bak copies.

Usage (Termux):
  cd path/to/WEBREPLITX5/frontend/quizx/Brain
  git pull
  python update_qbanks.py            # update both files
  python update_qbanks.py --dry-run  # only show what would change
  python update_qbanks.py --no-prune # do not remove missing files
  python update_qbanks.py --backup   # also keep .bak copies

Only the Python standard library is used (works on Python 3.6+).
"""

import argparse
import datetime
import json
import os
import re
import shutil
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
MANIFEST_FILE = os.path.join(BASE_DIR, "file-manifest.json")
METADATA_FILE = os.path.join(BASE_DIR, "website_metadata.json")

# Folders inside Brain that are never Q-bank content
IGNORE_DIRS = {".git", "node_modules", "__pycache__", ".github", ".vscode"}

# JSON files that are not content
IGNORE_FILES = {
    "file-manifest.json",
    "website_metadata.json",
    "manifest.json",
    "package.json",
    "package-lock.json",
}


# ----------------------------------------------------------------- helpers ---
def natural_key(text):
    """Sort '2_x' before '10_x' and ignore case."""
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", text)]


def load_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)


_ARTICLE_RE = re.compile(r'"type"\s*:\s*"article"', re.I)
_CONTENT_RE = re.compile(r'"content"\s*:')
_Q_MARKERS = re.compile(r'"(?:correct_answer|correct_choice_id|correct_option|answer)"\s*:')


def inspect_file(path):
    """Return ('quiz'|'article', number_of_questions) for one JSON file."""
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            raw = f.read()
    except OSError:
        return "quiz", 0

    try:
        data = json.loads(raw)
    except ValueError:
        data = None

    # some article files are not 100% valid JSON -> fallback below
    if data is not None:
        if isinstance(data, list):
            # plain list of questions
            return "quiz", len(data)

        if isinstance(data, dict):
            qs = data.get("questions")
            if isinstance(qs, list):
                return "quiz", len(qs)

            meta = data.get("meta") if isinstance(data.get("meta"), dict) else {}
            if str(meta.get("type", data.get("type", ""))).lower() == "article" or "content" in data:
                return "article", 0

            for k in ("num_questions", "total_questions"):
                if isinstance(data.get(k), int):
                    return "quiz", data[k]

            for v in data.values():
                # e.g. {"data": [ ...questions ]}
                if isinstance(v, list) and v and isinstance(v[0], dict) and (
                    "options" in v[0] or "choices" in v[0]
                ):
                    return "quiz", len(v)

        return "quiz", 0

    # ---- invalid JSON: use simple text checks
    if _ARTICLE_RE.search(raw[:3000]) or (
        _CONTENT_RE.search(raw[:3000]) and '"questions"' not in raw[:3000]
    ):
        return "article", 0

    return "quiz", len(_Q_MARKERS.findall(raw))


def scan_disk():
    """Return {relative_folder_path: [json files]} for every folder that has JSON files."""
    found = {}
    for root, dirs, files in os.walk(BASE_DIR):
        dirs[:] = [d for d in dirs if d not in IGNORE_DIRS and not d.startswith(".")]
        rel = os.path.relpath(root, BASE_DIR)
        if rel == ".":
            continue

        jsons = [
            f
            for f in files
            if f.lower().endswith(".json")
            and f not in IGNORE_FILES
            and not f.startswith(".")
        ]
        if jsons:
            found[rel.replace(os.sep, "/")] = jsons
    return found


def folder_stats(key, files):
    """Inspect all files of a folder -> (manifest_type, stats_dict)."""
    folder = os.path.join(BASE_DIR, *key.split("/"))
    questions = articles = quiz_files = 0

    for name in files:
        kind, n = inspect_file(os.path.join(folder, name))
        if kind == "article":
            articles += 1
        else:
            quiz_files += 1
            questions += n

    ftype = "article" if articles > quiz_files else "quiz"
    return ftype, {
        "sub_folders": 0,
        "items": len(files),
        "questions": questions,
        "articles": articles,
    }


# ---------------------------------------------------------- metadata tree ---
def find_child(node, name):
    for c in node.setdefault("children", []):
        if c.get("name") == name:
            return c
    return None


def find_node(root, key):
    node = root
    for part in key.split("/"):
        node = find_child(node, part)
        if node is None:
            return None
    return node


def ensure_content_node(root, key, stats, log):
    """Create (if needed) the categories along `key` and the final Content Folder."""
    parts = key.split("/")
    node = root

    for i, part in enumerate(parts[:-1]):
        child = find_child(node, part)
        if child is None:
            child = {
                "name": part,
                "type": "Category",
                "stats": {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0},
                "children": [],
            }
            node["children"].append(child)
            log.append("  + category " + "/".join(parts[: i + 1]))
        elif child.get("type") == "Content Folder":
            child["type"] = "Category"  # folder now also has sub-folders
        node = child

    leaf = find_child(node, parts[-1])
    if leaf is None:
        node["children"].append(
            {
                "name": parts[-1],
                "type": "Content Folder",
                "stats": stats,
                "children": [],
            }
        )
        log.append(
            "  + folder %s (%d files, %d Q, %d articles)"
            % (key, stats["items"], stats["questions"], stats["articles"])
        )
    elif leaf.get("type") == "Content Folder":
        leaf["stats"] = stats
    else:
        log.append(
            "  ! WARNING: '%s' has files AND sub-folders; its own files are only "
            "reachable through search." % key
        )


def remove_content_node(root, key):
    parts = key.split("/")
    parent = root if len(parts) == 1 else find_node(root, "/".join(parts[:-1]))
    if parent is None:
        return False
    for i, c in enumerate(parent.get("children", [])):
        if c.get("name") == parts[-1] and c.get("type") == "Content Folder":
            del parent["children"][i]
            return True
    return False


def drop_empty_categories(node):
    kids = node.get("children", [])
    for c in kids:
        drop_empty_categories(c)
    node["children"] = [
        c
        for c in kids
        if not (c.get("type") == "Category" and not c.get("children"))
    ]


def recompute(node):
    """Recalculate category totals bottom-up (Content Folder stats are kept)."""
    if node.get("type") == "Content Folder":
        node.setdefault(
            "stats", {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0}
        )
        return node["stats"]

    totals = {"items": 0, "questions": 0, "articles": 0}
    children = node.setdefault("children", [])
    for c in children:
        s = recompute(c)
        for k in totals:
            totals[k] += int(s.get(k, 0) or 0)

    node["stats"] = {
        "sub_folders": len(children),
        "items": totals["items"],
        "questions": totals["questions"],
        "articles": totals["articles"],
    }
    return node["stats"]


# -------------------------------------------------------------------- main ---
def main():
    ap = argparse.ArgumentParser(
        description="Update Brain file-manifest.json and website_metadata.json"
    )
    ap.add_argument("--dry-run", action="store_true", help="show changes, do not save")
    ap.add_argument(
        "--no-prune", action="store_true", help="keep manifest files/folders missing on disk"
    )
    ap.add_argument("--backup", action="store_true", help="also write .bak copies before saving")
    args = ap.parse_args()

    for p in (MANIFEST_FILE, METADATA_FILE):
        if not os.path.isfile(p):
            sys.exit(
                "ERROR: %s not found. Put this script inside the Brain folder."
                % os.path.basename(p)
            )

    print("Brain folder :", BASE_DIR)

    manifest = load_json(MANIFEST_FILE)
    metadata = load_json(METADATA_FILE)
    folders = manifest.setdefault("folders", {})

    disk = scan_disk()
    print("Scanning     : %d content folders found on disk\n" % len(disk))

    log = []
    added_folders = changed_folders = removed_folders = 0
    added_files = removed_files = 0
    to_refresh = []

    # 1) new folders + changed folders
    for key in sorted(disk, key=natural_key):
        disk_files = disk[key]

        if key not in folders:
            files = sorted(disk_files, key=natural_key)
            ftype, stats = folder_stats(key, files)
            folders[key] = {"type": ftype, "files": files}
            ensure_content_node(metadata, key, stats, log)
            added_folders += 1
            added_files += len(files)
            continue

        entry = folders[key]
        old = entry.get("files", [])
        disk_set, old_set = set(disk_files), set(old)
        new_files = sorted(disk_set - old_set, key=natural_key)
        gone = [f for f in old if f not in disk_set] if not args.no_prune else []

        if not new_files and not gone:
            continue

        entry["files"] = [f for f in old if f not in gone] + new_files
        changed_folders += 1
        added_files += len(new_files)
        removed_files += len(gone)
        log.append("  ~ updated %s (+%d / -%d files)" % (key, len(new_files), len(gone)))

        for f in new_files[:5]:
            log.append("      + " + f)
        if len(new_files) > 5:
            log.append("      + ... %d more" % (len(new_files) - 5))
        for f in gone[:5]:
            log.append("      - " + f)

        to_refresh.append(key)

    # 2) folders deleted from disk
    if not args.no_prune:
        for key in [k for k in folders if k not in disk]:
            del folders[key]
            removed_folders += 1
            remove_content_node(metadata, key)
            log.append("  - removed %s (folder no longer exists)" % key)

    drop_empty_categories(metadata)

    # 3) refresh stats of changed folders
    for key in to_refresh:
        node = find_node(metadata, key)
        if node is not None and node.get("type") == "Content Folder":
            ftype, stats = folder_stats(key, folders[key]["files"])
            node["stats"] = stats
            folders[key]["type"] = ftype

    before = json.dumps(metadata.get("stats", {}), sort_keys=True)
    recompute(metadata)
    totals_changed = before != json.dumps(metadata.get("stats", {}), sort_keys=True)

    # ------------------------------------------------------------- report ---
    print("\n".join(log) if log else "  Nothing new - everything is already up to date.")

    s = metadata["stats"]
    print("\nSummary")
    print("  New folders     :", added_folders)
    print("  Updated folders :", changed_folders)
    print("  Removed folders :", removed_folders)
    print("  Files added     :", added_files)
    print("  Files removed   :", removed_files)
    print(
        "  TOTAL now       : %d platforms | %d items | %d questions | %d articles"
        % (s["sub_folders"], s["items"], s["questions"], s["articles"])
    )

    if not (log or totals_changed):
        return

    if args.dry_run:
        print("\n[DRY RUN] Nothing saved. Run again without --dry-run to save.")
        return

    manifest["lastUpdated"] = datetime.date.today().isoformat()

    if args.backup:
        for p in (MANIFEST_FILE, METADATA_FILE):
            shutil.copy2(p, p + ".bak")

    save_json(MANIFEST_FILE, manifest)
    save_json(METADATA_FILE, metadata)

    print(
        "\nSaved: file-manifest.json and website_metadata.json"
        + (" (backups: *.bak)" if args.backup else "")
    )
    print('Next : git add -A && git commit -m "Update Q banks" && git push')


if __name__ == "__main__":
    main()

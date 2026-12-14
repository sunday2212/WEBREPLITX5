#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_qbanks_r2.py - R2 Q-bank auto-updater
=============================================

Scans every Q-bank folder inside a Cloudflare R2 bucket and automatically updates:
  1. file-manifest.json      -> list of JSON files for every content folder
  2. website_metadata.json   -> folder tree + Questions / Articles / Items counts

Reads R2 credentials from environment variables (or a .env file):
  R2_ACCESS_KEY_ID
  R2_SECRET_ACCESS_KEY
  R2_ACCOUNT_ID
  R2_BUCKET_NAME

Usage (Termux):
  cd ~/WEBREPLITX5/frontend/quizx/Brain
  # create .env with the 4 R2_* vars (see below)
  python update_qbanks_r2.py             # scan R2 + update manifest/metadata in R2
  python update_qbanks_r2.py --dry-run   # only show what would change
  python update_qbanks_r2.py --no-prune  # do not remove missing files
  python update_qbanks_r2.py --local     # also save updated files locally (for git)
  python update_qbanks_r2.py --local --backup
  python update_qbanks_r2.py --workers 40   # more concurrent downloads
"""

import argparse
import datetime
import json
import os
import re
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed

try:
    import boto3
    from botocore.config import Config
    from botocore.exceptions import ClientError
except ImportError:
    sys.exit("ERROR: boto3 not installed. Run: pip install boto3")

try:
    from dotenv import load_dotenv
    _here = os.path.dirname(os.path.abspath(__file__))
    load_dotenv(os.path.join(_here, ".env"))
    load_dotenv(os.path.join(os.getcwd(), ".env"))
except ImportError:
    pass

MANIFEST_KEY = "file-manifest.json"
METADATA_KEY = "website_metadata.json"

IGNORE_FILES = {
    "file-manifest.json",
    "website_metadata.json",
    "manifest.json",
    "package.json",
    "package-lock.json",
    ".DS_Store",
}


def natural_key(text):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", text)]


def r2_config_missing():
    need = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_ACCOUNT_ID", "R2_BUCKET_NAME"]
    return [k for k in need if not os.environ.get(k)]


def make_client():
    return boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
        config=Config(signature_version="s3v4", retries={"max_attempts": 5}),
    )


def list_all_keys(client, bucket):
    keys = []
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket):
        for obj in page.get("Contents", []) or []:
            keys.append(obj["Key"])
    return keys


def get_json(client, bucket, key, default=None):
    try:
        obj = client.get_object(Bucket=bucket, Key=key)
        return json.loads(obj["Body"].read().decode("utf-8"))
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code")
        if code in ("NoSuchKey", "404", "NotFound"):
            return default
        raise


def put_json(client, bucket, key, data):
    body = json.dumps(data, indent=2, ensure_ascii=False).encode("utf-8")
    client.put_object(Bucket=bucket, Key=key, Body=body,
                      ContentType="application/json; charset=utf-8")


def scan_r2(client, bucket):
    """Return {folder_path: [json filenames]} — only folders with at least one json."""
    found = {}
    for key in list_all_keys(client, bucket):
        if "/" not in key:
            continue
        if not key.lower().endswith(".json"):
            continue
        filename = key.rsplit("/", 1)[-1]
        if filename in IGNORE_FILES or filename.startswith("."):
            continue
        folder = key.rsplit("/", 1)[0]
        found.setdefault(folder, []).append(filename)
    return found


_ARTICLE_RE = re.compile(r'"type"\s*:\s*"article"', re.I)
_CONTENT_RE = re.compile(r'"content"\s*:')
_Q_MARKERS = re.compile(r'"(?:correct_answer|correct_choice_id|correct_option|answer)"\s*:')


def inspect_json_bytes(raw_bytes):
    try:
        raw = raw_bytes.decode("utf-8", errors="replace")
    except Exception:
        return "quiz", 0

    try:
        data = json.loads(raw)
    except ValueError:
        data = None

    if data is not None:
        if isinstance(data, list):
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
                if isinstance(v, list) and v and isinstance(v[0], dict) and (
                    "options" in v[0] or "choices" in v[0]
                ):
                    return "quiz", len(v)
        return "quiz", 0

    if _ARTICLE_RE.search(raw[:3000]) or (
        _CONTENT_RE.search(raw[:3000]) and '"questions"' not in raw[:3000]
    ):
        return "article", 0

    return "quiz", len(_Q_MARKERS.findall(raw))


def inspect_r2_file(client, bucket, key):
    try:
        obj = client.get_object(Bucket=bucket, Key=key)
        return key, inspect_json_bytes(obj["Body"].read())
    except ClientError:
        return key, ("quiz", 0)


def folder_stats(client, bucket, folder_key, files, workers=20):
    results = {}
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futures = [ex.submit(inspect_r2_file, client, bucket, f"{folder_key}/{f}") for f in files]
        for fut in as_completed(futures):
            try:
                key, info = fut.result()
                results[key] = info
            except Exception:
                pass

    questions = articles = quiz_files = 0
    for f in files:
        kind, n = results.get(f"{folder_key}/{f}", ("quiz", 0))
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


# ---- metadata tree helpers ----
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
    parts = key.split("/")
    node = root
    for i, part in enumerate(parts[:-1]):
        child = find_child(node, part)
        if child is None:
            child = {
                "name": part, "type": "Category",
                "stats": {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0},
                "children": [],
            }
            node["children"].append(child)
            log.append("  + category " + "/".join(parts[: i + 1]))
        elif child.get("type") == "Content Folder":
            child["type"] = "Category"
        node = child

    leaf = find_child(node, parts[-1])
    if leaf is None:
        node["children"].append({
            "name": parts[-1], "type": "Content Folder",
            "stats": stats, "children": [],
        })
        log.append("  + folder %s (%d files, %d Q, %d articles)"
                   % (key, stats["items"], stats["questions"], stats["articles"]))
    elif leaf.get("type") == "Content Folder":
        leaf["stats"] = stats
    else:
        log.append("  ! WARNING: '%s' has files AND sub-folders; its own files are only "
                   "reachable through search." % key)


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
        c for c in kids if not (c.get("type") == "Category" and not c.get("children"))
    ]


def recompute(node):
    if node.get("type") == "Content Folder":
        node.setdefault("stats", {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0})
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


def main():
    ap = argparse.ArgumentParser(
        description="Update Brain file-manifest.json and website_metadata.json in R2"
    )
    ap.add_argument("--dry-run", action="store_true", help="show changes, do not save")
    ap.add_argument("--no-prune", action="store_true",
                    help="keep manifest files/folders missing in R2")
    ap.add_argument("--local", action="store_true",
                    help="also save updated JSON files into local folder (for git)")
    ap.add_argument("--backup", action="store_true",
                    help="with --local, keep .bak copies of old local files")
    ap.add_argument("--workers", type=int, default=20,
                    help="concurrent R2 downloads (default 20)")
    args = ap.parse_args()

    missing = r2_config_missing()
    if missing:
        sys.exit(
            "ERROR: Missing env vars: " + ", ".join(missing) + "\n"
            "Create .env in this folder with:\n"
            "  R2_ACCESS_KEY_ID=...\n"
            "  R2_SECRET_ACCESS_KEY=...\n"
            "  R2_ACCOUNT_ID=...\n"
            "  R2_BUCKET_NAME=brain-questions\n"
            "or export them in your shell."
        )

    bucket = os.environ["R2_BUCKET_NAME"]
    print("R2 bucket    :", bucket)
    print("Account ID   :", os.environ["R2_ACCOUNT_ID"])

    client = make_client()

    manifest = get_json(client, bucket, MANIFEST_KEY, default=None)
    if manifest is None:
        print("WARNING: file-manifest.json missing from R2 — starting fresh.")
        manifest = {"version": "1.0", "folders": {}}

    metadata = get_json(client, bucket, METADATA_KEY, default=None)
    if metadata is None:
        print("WARNING: website_metadata.json missing from R2 — starting fresh.")
        metadata = {
            "name": "Root", "type": "Root",
            "stats": {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0},
            "children": [],
        }

    folders = manifest.setdefault("folders", {})
    disk = scan_r2(client, bucket)
    print("Scanning     : %d content folders found in R2\n" % len(disk))

    log = []
    added_folders = changed_folders = removed_folders = 0
    added_files = removed_files = 0
    to_refresh = []

    for key in sorted(disk, key=natural_key):
        disk_files = disk[key]

        if key not in folders:
            files = sorted(disk_files, key=natural_key)
            ftype, stats = folder_stats(client, bucket, key, files, args.workers)
            folders[key] = {"type": ftype, "files": files}
            ensure_content_node(metadata, key, stats, log)
            added_folders += 1
            added_files += len(files)
            log.append("  + folder %s: %d files (type=%s)" % (key, len(files), ftype))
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

    if not args.no_prune:
        for key in [k for k in folders if k not in disk]:
            del folders[key]
            removed_folders += 1
            remove_content_node(metadata, key)
            log.append("  - removed %s (folder no longer exists in R2)" % key)

    drop_empty_categories(metadata)

    for key in to_refresh:
        node = find_node(metadata, key)
        if node is not None and node.get("type") == "Content Folder":
            ftype, stats = folder_stats(client, bucket, key, folders[key]["files"], args.workers)
            node["stats"] = stats
            folders[key]["type"] = ftype

    before = json.dumps(metadata.get("stats", {}), sort_keys=True)
    recompute(metadata)
    totals_changed = before != json.dumps(metadata.get("stats", {}), sort_keys=True)

    print("\n".join(log) if log else "  Nothing new - everything is already up to date.")

    s = metadata["stats"]
    print("\nSummary")
    print("  New folders     :", added_folders)
    print("  Updated folders :", changed_folders)
    print("  Removed folders :", removed_folders)
    print("  Files added     :", added_files)
    print("  Files removed   :", removed_files)
    print("  TOTAL now       : %d platforms | %d items | %d questions | %d articles"
          % (s.get("sub_folders", 0), s.get("items", 0),
             s.get("questions", 0), s.get("articles", 0)))

    if not (log or totals_changed):
        return

    if args.dry_run:
        print("\n[DRY RUN] Nothing saved. Run again without --dry-run to save.")
        return

    manifest["lastUpdated"] = datetime.date.today().isoformat()

    put_json(client, bucket, MANIFEST_KEY, manifest)
    put_json(client, bucket, METADATA_KEY, metadata)
    print("\n✅ Updated in R2:")
    print(f"   {MANIFEST_KEY}")
    print(f"   {METADATA_KEY}")

    if args.local:
        base = os.path.dirname(os.path.abspath(__file__))
        mpath = os.path.join(base, MANIFEST_KEY)
        mpath2 = os.path.join(base, METADATA_KEY)
        if args.backup:
            for p in (mpath, mpath2):
                if os.path.isfile(p):
                    shutil.copy2(p, p + ".bak")
        with open(mpath, "w", encoding="utf-8") as f:
            json.dump(manifest, f, indent=2, ensure_ascii=False); f.write("\n")
        with open(mpath2, "w", encoding="utf-8") as f:
            json.dump(metadata, f, indent=2, ensure_ascii=False); f.write("\n")
        print(f"   Saved locally: {mpath}")
        print(f"   Saved locally: {mpath2}")
        print('   Next: git add -A && git commit -m "Update Q banks" && git push')


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
update_qbanks_r2.py - Brain Q-bank updater for files stored in Cloudflare R2
============================================================================

What it does
------------
1. Lists every JSON file in your R2 bucket (brain-questions).
2. Compares it with the LOCAL file-manifest.json + website_metadata.json
   (the copies in this folder - these are the ones the website really uses).
3. Adds NEW folders / NEW files, downloads only the new files to count
   their questions/articles, and recalculates every category total.
4. Saves both files here (then you git commit + push -> website updated).

Safe by design
--------------
* Existing folders keep their position (old links / bookmarks keep working).
  New folders are added at the END of their parent category.
* Nothing is deleted unless you pass --prune.
* --dry-run shows what would change without saving.

Termux usage
------------
  cd ~/WEBREPLITX5/frontend/quizx/Brain
  pip install boto3 python-dotenv
  python update_qbanks_r2.py --dry-run          # preview
  python update_qbanks_r2.py --backup           # save (keeps .bak copies)
  cd ~/WEBREPLITX5 && git add frontend/quizx/Brain/file-manifest.json \
      frontend/quizx/Brain/website_metadata.json && \
      git commit -m "Update Q banks" && git push

Options
-------
  --dry-run         only show changes
  --backup          keep file-manifest.json.bak / website_metadata.json.bak
  --prune           also REMOVE files/folders that are no longer in R2
  --only PREFIX     only check folders starting with PREFIX (e.g. --only Marrow)
  --upload-r2       also upload the two JSON files to the R2 bucket root
  --prefix P        if your R2 keys start with a prefix (e.g. "quizx/Brain/")
  --workers N       parallel downloads (default 8 - good for phones)
  --verbose         print every file that is counted

Env vars (in .env next to this script, NEVER commit it):
  R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_BUCKET_NAME
"""

import argparse
import datetime
import json
import os
import re
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

try:
    import boto3
    from botocore.config import Config
    from botocore.exceptions import ClientError
except ImportError:
    sys.exit("ERROR: boto3 not installed. Run: pip install boto3 python-dotenv")

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

try:
    from dotenv import load_dotenv
    load_dotenv(os.path.join(BASE_DIR, ".env"))
    load_dotenv(os.path.join(os.getcwd(), ".env"))
except ImportError:
    pass

MANIFEST_NAME = "file-manifest.json"
METADATA_NAME = "website_metadata.json"
MANIFEST_FILE = os.path.join(BASE_DIR, MANIFEST_NAME)
METADATA_FILE = os.path.join(BASE_DIR, METADATA_NAME)

IGNORE_FILES = {
    "file-manifest.json",
    "website_metadata.json",
    "manifest.json",
    "package.json",
    "package-lock.json",
    ".DS_Store",
}


def empty_stats():
    return {"sub_folders": 0, "items": 0, "questions": 0, "articles": 0}


def natural_key(text):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", text)]


# ── R2 ───────────────────────────────────────────────────────────────────────
def r2_config_missing():
    need = ["R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_ACCOUNT_ID", "R2_BUCKET_NAME"]
    return [k for k in need if not os.environ.get(k, "").strip()]


def make_client():
    return boto3.client(
        "s3",
        endpoint_url="https://%s.r2.cloudflarestorage.com" % os.environ["R2_ACCOUNT_ID"].strip(),
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"].strip(),
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"].strip(),
        region_name="auto",
        config=Config(
            signature_version="s3v4",
            retries={"max_attempts": 5, "mode": "standard"},
            connect_timeout=20,
            read_timeout=120,
            max_pool_connections=32,
        ),
    )


def list_all_keys(client, bucket, prefix=""):
    keys = []
    kw = {"Bucket": bucket}
    if prefix:
        kw["Prefix"] = prefix
    for page in client.get_paginator("list_objects_v2").paginate(**kw):
        for obj in page.get("Contents", []) or []:
            keys.append(obj["Key"])
    return keys


def scan_r2(client, bucket, prefix=""):
    """{ "Marrow/New Folder/Sub": ["a.json", ...] } - folder keys WITHOUT prefix."""
    found = {}
    for key in list_all_keys(client, bucket, prefix):
        rel = key[len(prefix):] if prefix and key.startswith(prefix) else key
        if "/" not in rel or not rel.lower().endswith(".json"):
            continue
        folder, name = rel.rsplit("/", 1)
        if name in IGNORE_FILES or name.startswith(".") or not folder:
            continue
        found.setdefault(folder, []).append(name)
    return found


# ── JSON inspection (question / article counting) ────────────────────────────
_ARTICLE_RE = re.compile(r'"type"\s*:\s*"article"', re.I)
_CONTENT_RE = re.compile(r'"content"\s*:')
_Q_MARKERS = re.compile(r'"(?:correct_answer|correct_choice_id|correct_option|answer)"\s*:')


def inspect_json_bytes(raw_bytes):
    """Return ("quiz", n_questions) or ("article", 0)."""
    raw = raw_bytes.decode("utf-8-sig", errors="replace")
    try:
        data = json.loads(raw)
    except ValueError:
        data = None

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

    # Broken / non-standard JSON -> best effort guess
    head = raw[:3000]
    if _ARTICLE_RE.search(head) or (_CONTENT_RE.search(head) and '"questions"' not in head):
        return "article", 0
    return "quiz", len(_Q_MARKERS.findall(raw))


def count_files(client, bucket, prefix, folder, files, workers, verbose=False):
    """Download the given files and return (questions, articles, failed_files)."""
    q = a = 0
    failed = []
    if not files:
        return q, a, failed

    def one(name):
        obj = client.get_object(Bucket=bucket, Key="%s%s/%s" % (prefix, folder, name))
        return inspect_json_bytes(obj["Body"].read())

    done = 0
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        futs = {ex.submit(one, f): f for f in files}
        for fut in as_completed(futs):
            name = futs[fut]
            done += 1
            try:
                kind, n = fut.result()
                if kind == "article":
                    a += 1
                else:
                    q += n
                if verbose:
                    print("    %s -> %s %s" % (name, kind, n if kind == "quiz" else ""), flush=True)
            except Exception as e:
                failed.append(name)
                print("    ! could not read %s/%s (%s)" % (folder, name, e), flush=True)
            if not verbose and len(files) >= 20 and (done % 20 == 0 or done == len(files)):
                print("    counted %d/%d files" % (done, len(files)), flush=True)
    return q, a, failed


# ── metadata tree helpers ────────────────────────────────────────────────────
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


def ensure_content_node(root, key, log):
    """Create missing categories + the content-folder node. Returns the node."""
    parts = key.split("/")
    node = root

    for i, part in enumerate(parts[:-1]):
        child = find_child(node, part)
        if child is None:
            child = {"name": part, "type": "Category", "stats": empty_stats(), "children": []}
            node["children"].append(child)  # appended at END -> old indices unchanged
            log.append("  + category " + "/".join(parts[: i + 1]))
        elif child.get("type") == "Content Folder":
            log.append(
                "  ! WARNING: '%s' has JSON files AND sub-folders. It becomes a "
                "category; its own JSON files will not be listed on the site. "
                "Move them into a sub-folder." % "/".join(parts[: i + 1])
            )
            child["type"] = "Category"
        node = child

    leaf = find_child(node, parts[-1])
    if leaf is None:
        leaf = {"name": parts[-1], "type": "Content Folder", "stats": empty_stats(), "children": []}
        node["children"].append(leaf)
    elif leaf.get("type") != "Content Folder":
        if leaf.get("children"):
            log.append(
                "  ! WARNING: '%s' has JSON files AND sub-folders - its own JSON "
                "files will not be listed on the site. Move them into a sub-folder." % key
            )
            return None
        leaf["type"] = "Content Folder"
        leaf.setdefault("stats", empty_stats())
        leaf.setdefault("children", [])
    return leaf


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
    for c in node.get("children", []):
        drop_empty_categories(c)
    node["children"] = [
        c for c in node.get("children", [])
        if not (c.get("type") == "Category" and not c.get("children"))
    ]


def recompute(node):
    """Recalculate every Category total from its children."""
    if node.get("type") == "Content Folder":
        st = node.setdefault("stats", empty_stats())
        st["sub_folders"] = 0
        return st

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


# ── local files ──────────────────────────────────────────────────────────────
def load_local(path):
    if not os.path.isfile(path):
        return None
    with open(path, "r", encoding="utf-8-sig") as f:
        return json.load(f)


def save_local(path, data, backup):
    if backup and os.path.isfile(path):
        shutil.copy2(path, path + ".bak")
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write("\n")
    os.replace(tmp, path)  # atomic: never leaves a half-written file


def get_r2_json(client, bucket, key):
    try:
        obj = client.get_object(Bucket=bucket, Key=key)
        return json.loads(obj["Body"].read().decode("utf-8-sig"))
    except ClientError:
        return None


def put_r2_json(client, bucket, key, data):
    body = json.dumps(data, indent=2, ensure_ascii=False).encode("utf-8")
    client.put_object(
        Bucket=bucket, Key=key, Body=body,
        ContentType="application/json; charset=utf-8",
        CacheControl="no-cache",
    )


# ── main ─────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="Update Brain file-manifest.json + website_metadata.json from R2")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--backup", action="store_true")
    ap.add_argument("--prune", action="store_true", help="remove files/folders that are no longer in R2")
    ap.add_argument("--only", default="", help="only check folders starting with this path (e.g. Marrow)")
    ap.add_argument("--upload-r2", action="store_true", help="also upload the 2 JSON files to R2")
    ap.add_argument("--prefix", default="", help="R2 key prefix, e.g. 'quizx/Brain/' (default: none)")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    missing = r2_config_missing()
    if missing:
        sys.exit(
            "ERROR: Missing env vars: %s\nPut them in %s"
            % (", ".join(missing), os.path.join(BASE_DIR, ".env"))
        )

    prefix = args.prefix.strip().lstrip("/")
    if prefix and not prefix.endswith("/"):
        prefix += "/"
    only = args.only.strip().strip("/")

    t0 = time.time()
    bucket = os.environ["R2_BUCKET_NAME"].strip()
    client = make_client()

    print("R2 bucket :", bucket)
    print("Local dir :", BASE_DIR)

    # 1) Base = LOCAL files (these are deployed with the website). R2 copy only as fallback.
    manifest = load_local(MANIFEST_FILE)
    metadata = load_local(METADATA_FILE)
    if manifest is None:
        print("! local %s not found - trying the copy in R2" % MANIFEST_NAME)
        manifest = get_r2_json(client, bucket, prefix + MANIFEST_NAME)
    if metadata is None:
        print("! local %s not found - trying the copy in R2" % METADATA_NAME)
        metadata = get_r2_json(client, bucket, prefix + METADATA_NAME)
    if manifest is None:
        manifest = {"version": "1.0", "folders": {}}
    if metadata is None:
        metadata = {"name": "NEXTPULSE", "type": "Category", "stats": empty_stats(), "children": []}
    folders = manifest.setdefault("folders", {})
    print("Manifest  : %d folders already listed" % len(folders))

    # 2) What is in R2 right now
    print("Listing R2 ... (can take a minute)", flush=True)
    try:
        r2 = scan_r2(client, bucket, prefix)
    except ClientError as e:
        sys.exit("ERROR: could not list the bucket - check the keys / bucket name.\n%s" % e)
    except Exception as e:
        sys.exit("ERROR: could not reach R2 (internet / account id?).\n%s" % e)

    if only:
        r2 = {k: v for k, v in r2.items() if k == only or k.startswith(only + "/")}

    print(
        "R2        : %d content folders, %d JSON files%s\n"
        % (len(r2), sum(len(v) for v in r2.values()), (" (only '%s')" % only) if only else ""),
        flush=True,
    )
    if not r2:
        sys.exit(
            "Nothing found in R2%s. Check the folder name / --prefix."
            % ((" under '%s'" % only) if only else "")
        )

    log, warnings = [], []
    new_folders = upd_folders = rem_folders = add_files = rem_files = 0
    changed = False

    keys = sorted(r2, key=natural_key)
    for idx, key in enumerate(keys, 1):
        r2_files = sorted(r2[key], key=natural_key)
        r2_set = set(r2_files)

        if key not in folders:
            # ── brand-new folder ──
            print("[%d/%d] NEW %s (%d files)" % (idx, len(keys), key, len(r2_files)), flush=True)
            q, a, failed = count_files(client, bucket, prefix, key, r2_files, args.workers, args.verbose)
            node = ensure_content_node(metadata, key, log)
            if node is None:
                warnings.extend(l for l in log if l.startswith("  !"))
                continue
            ftype = "article" if a > (len(r2_files) - a) else "quiz"
            folders[key] = {"type": ftype, "files": r2_files}
            node["stats"] = {"sub_folders": 0, "items": len(r2_files), "questions": q, "articles": a}
            log.append(
                "  + folder %s : %d files, %d questions, %d articles (type=%s)"
                % (key, len(r2_files), q, a, ftype)
            )
            if failed:
                warnings.append(
                    "  ! %s: %d file(s) could not be read - counts may be low, run again"
                    % (key, len(failed))
                )
            new_folders += 1
            add_files += len(r2_files)
            changed = True
            continue

        # ── existing folder ──
        entry = folders[key]
        old = entry.get("files", [])
        new_files = [f for f in r2_files if f not in set(old)]
        gone = [f for f in old if f not in r2_set] if args.prune else []
        node = find_node(metadata, key)

        if not new_files and not gone:
            if args.verbose:
                print("[%d/%d] ok %s" % (idx, len(keys), key), flush=True)
            continue  # unchanged -> never touch it

        print("[%d/%d] UPD %s (+%d / -%d files)" % (idx, len(keys), key, len(new_files), len(gone)), flush=True)
        entry["files"] = [f for f in old if f not in gone] + new_files
        add_files += len(new_files)
        rem_files += len(gone)
        changed = True

        if node is None or node.get("type") != "Content Folder":
            warnings.append(
                "  ! %s: file list updated, but its counts were not changed "
                "(name differs in website_metadata.json)" % key
            )
            upd_folders += 1
            continue

        st = node.setdefault("stats", empty_stats())
        if gone or not st.get("items"):
            q, a, _ = count_files(client, bucket, prefix, key, entry["files"], args.workers, args.verbose)
            st.update({"items": len(entry["files"]), "questions": q, "articles": a})
        else:
            q, a, _ = count_files(client, bucket, prefix, key, new_files, args.workers, args.verbose)
            st["items"] = len(entry["files"])
            st["questions"] = int(st.get("questions", 0) or 0) + q
            st["articles"] = int(st.get("articles", 0) or 0) + a
        log.append("  ~ updated %s (+%d / -%d files, +%d questions)" % (key, len(new_files), len(gone), q))
        upd_folders += 1

    # Folders listed in the manifest but not in R2 (only check in scope)
    scope = [k for k in folders if not only or k == only or k.startswith(only + "/")]
    missing_in_r2 = [k for k in scope if k not in r2]
    if missing_in_r2:
        if args.prune:
            for k in missing_in_r2:
                del folders[k]
                remove_content_node(metadata, k)
                log.append("  - removed %s (not in R2)" % k)
                rem_folders += 1
            drop_empty_categories(metadata)
            changed = True
        else:
            print("\nNote: %d folder(s) in the manifest are not in R2 (kept; use --prune to remove):"
                  % len(missing_in_r2))
            for k in missing_in_r2[:15]:
                print("   ?", k)
            if len(missing_in_r2) > 15:
                print("   ... and %d more" % (len(missing_in_r2) - 15))

    before = json.dumps(metadata.get("stats", {}), sort_keys=True)
    recompute(metadata)
    if before != json.dumps(metadata.get("stats", {}), sort_keys=True):
        changed = True

    print("\nChanges")
    print("\n".join(log) if log else "  Nothing new - everything is already up to date.")
    if warnings:
        print("\n".join(sorted(set(warnings))))

    s = metadata["stats"]
    print("\nSummary")
    print("  New folders     :", new_folders)
    print("  Updated folders :", upd_folders)
    print("  Removed folders :", rem_folders)
    print("  Files added     :", add_files)
    print("  Files removed   :", rem_files)
    print(
        "  TOTAL now       : %s platforms | %s items | %s questions | %s articles"
        % (s.get("sub_folders", 0), s.get("items", 0), s.get("questions", 0), s.get("articles", 0))
    )
    print("  Elapsed         : %.1fs" % (time.time() - t0))

    if not changed:
        return
    if args.dry_run:
        print("\n[DRY RUN] Nothing saved. Run again without --dry-run to save.")
        return

    manifest["lastUpdated"] = datetime.date.today().isoformat()
    save_local(MANIFEST_FILE, manifest, args.backup)
    save_local(METADATA_FILE, metadata, args.backup)
    print("\n✅ Saved:\n   %s\n   %s" % (MANIFEST_FILE, METADATA_FILE))

    if args.upload_r2:
        put_r2_json(client, bucket, prefix + MANIFEST_NAME, manifest)
        put_r2_json(client, bucket, prefix + METADATA_NAME, metadata)
        print("✅ Also uploaded both files to R2 (%s)" % bucket)

    print("\nNext: git add + commit + push so the website shows the new folders.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit("\nStopped - nothing was saved.")

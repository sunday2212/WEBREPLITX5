"""fix_subjects.py - keeps every subjects.html inside 1234xxx/ in sync.

Run from Termux (from any folder):
    python3 fix_subjects.py

Preview only, change nothing:
    python3 fix_subjects.py --dry-run

What it does (ONLY inside the 1234xxx/ folder):
1. Every folder that has lecture .html files OR sub-folders with content
   gets a subjects.html (created if missing).
2. Each subjects.html gets a card for every .html file in its folder and
   for every sub-folder (linking to <sub-folder>/subjects.html).
3. Every top-level folder of 1234xxx/ gets a card on 00x12345.html.
4. Cards whose link destination no longer exists are removed
   (destination PATH is checked, exact spelling + capital letters;
   the card's display name is never used for matching).
5. Folders whose name starts with "test" are skipped completely
   (never scanned, never linked, never added to 00x12345.html).
"""

import os
import re
import sys
import html
import random
from urllib.parse import unquote

ROOT_NAME = "1234xxx"
HOME_PAGE = "00x12345.html"
SUBJECTS = "subjects.html"
FOLDER_ICON = "fas fa-folder-open"
DRY_RUN = "--dry-run" in sys.argv

MEDICAL_ICONS = [
    "fas fa-stethoscope",
    "fas fa-heartbeat",
    "fas fa-brain",
    "fas fa-bone",
    "fas fa-eye",
    "fas fa-tooth",
    "fas fa-lungs",
    "fas fa-heart",
    "fas fa-syringe",
    "fas fa-pills",
    "fas fa-vials",
    "fas fa-microscope",
    "fas fa-x-ray",
    "fas fa-dna",
    "fas fa-ambulance",
    "fas fa-hospital",
    "fas fa-user-md",
    "fas fa-notes-medical",
    "fas fa-file-medical",
    "fas fa-prescription",
    "fas fa-prescription-bottle",
    "fas fa-thermometer",
    "fas fa-band-aid",
    "fas fa-diagnoses",
    "fas fa-procedures",
    "fas fa-hospital-user",
    "fas fa-child",
    "fas fa-baby",
    "fas fa-deaf",
    "fas fa-allergies",
    "fas fa-book-medical",
    "fas fa-virus",
    "fas fa-bacterium",
    "fas fa-capsules",
    "fas fa-first-aid",
    "fas fa-medkit",
    "fas fa-radiation",
    "fas fa-wheelchair",
    "fas fa-pump-medical",
    "fas fa-head-side-mask",
    "fas fa-head-side-cough",
    "fas fa-lungs-virus",
    "fas fa-biohazard",
    "fas fa-flask",
    "fas fa-tablets",
]

# links inside onclick="window.location.href='...'", href="...", data-lock-href="..."
LINK_RE = re.compile(
    r"""(?:location\.href|data-lock-href|href)\s*=\s*(['"])((?:\\.|(?!\1).)*?)\1"""
)
CARD_OPEN_RE = re.compile(r"<(div|button)\b[^>]*>", re.I)
CARD_LINK_RE = re.compile(
    r"""(?:location\.href|data-lock-href)\s*=\s*(['"])((?:\\.|(?!\1).)*?)\1"""
)

stats = {"created": 0, "updated": 0, "added": 0, "removed": 0}


# ────────────────────────────── helpers ──────────────────────────────

def is_test(name):
    return name.lower().startswith("test")


def natural_key(s):
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


_listdir_cache = {}


def _listdir(path):
    if path not in _listdir_cache:
        try:
            _listdir_cache[path] = set(os.listdir(path or "."))
        except OSError:
            _listdir_cache[path] = set()
    return _listdir_cache[path]


def exact_exists(rel):
    """True only if every part of the path exists with EXACT spelling/case
    (works the same on case-insensitive Android storage and on the web)."""
    cur = ""
    for part in rel.split("/"):
        if part in ("", "."):
            continue
        if part not in _listdir(cur):
            return False
        cur = os.path.join(cur, part) if cur else part
    return True


def in_root(rel):
    return rel == ROOT_NAME or rel.startswith(ROOT_NAME + "/")


def touches_test(rel):
    # any folder (not the final file) inside 1234xxx whose name starts with test
    return any(is_test(p) for p in rel.split("/")[1:-1])


def resolve(dirpath, href):
    """Turn an href found in a page inside dirpath into a path relative to the
    project folder (where 00x12345.html is).  None = external link."""
    href = html.unescape(href.replace("\\'", "'").replace('\\"', '"')).strip()
    href = re.split(r"[?#]", href, maxsplit=1)[0]
    if not href or re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", href) or href.startswith("//"):
        return None
    href = unquote(href)
    if href.startswith("/"):
        rel = href.lstrip("/")
    else:
        rel = os.path.join(dirpath, href) if dirpath else href
    rel = os.path.normpath(rel).replace("\\", "/")
    if rel.startswith(".."):
        return None
    return rel


def js_href(path):
    """Make a path safe inside onclick="window.location.href='...'" """
    return path.replace("\\", "/").replace("'", "\\'").replace('"', "&quot;")


def rel_prefix(dirpath):
    depth = len(dirpath.replace("\\", "/").strip("/").split("/"))
    return "../" * depth


def read(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def write(path, content):
    if DRY_RUN:
        return
    with open(path, "w", encoding="utf-8") as f:
        f.write(content)


def referenced_targets(content, dirpath):
    out = set()
    for m in LINK_RE.finditer(content):
        rel = resolve(dirpath, m.group(2))
        if rel:
            out.add(rel)
    return out


def matching_close(content, open_end, tag):
    """Index just after the closing tag that matches an opening tag."""
    if tag == "button":
        i = content.lower().find("</button>", open_end)
        return -1 if i == -1 else i + len("</button>")
    depth = 1
    for m in re.compile(r"<(/?)div\b[^>]*>", re.I).finditer(content, open_end):
        depth += -1 if m.group(1) else 1
        if depth == 0:
            return m.end()
    return -1


def find_cards(content):
    """Yield (start, end, href) for every clickable card inside <main>."""
    lo = content.find("<main")
    hi = content.rfind("</main>")
    if lo == -1 or hi == -1:
        return []
    cards, pos = [], lo
    while True:
        m = CARD_OPEN_RE.search(content, pos, hi)
        if not m:
            break
        tag_txt = m.group(0)
        link = CARD_LINK_RE.search(tag_txt)
        if not link or "back-button" in tag_txt or "history.back" in tag_txt:
            pos = m.end()
            continue
        end = matching_close(content, m.end(), m.group(1).lower())
        if end == -1 or end > hi:
            pos = m.end()
            continue
        cards.append((m.start(), end, link.group(2)))
        pos = end
    return cards


def remove_broken_cards(content, dirpath, label):
    """Delete cards whose destination inside 1234xxx/ doesn't exist."""
    removed = []
    for start, end, href in reversed(find_cards(content)):
        rel = resolve(dirpath, href)
        if not rel or not in_root(rel) or touches_test(rel):
            continue
        if exact_exists(rel):
            continue
        # also swallow the indentation before and the newline after the card
        s = start
        while s > 0 and content[s - 1] in " \t":
            s -= 1
        e = end
        while e < len(content) and content[e] in " \t":
            e += 1
        if e < len(content) and content[e] == "\n":
            e += 1
        content = content[:s] + content[e:]
        removed.append(href)
    if removed:
        print(f"\nCLEANING {label}")
        for h in reversed(removed):
            print(f"  - {h}  (destination not found -> card removed)")
        stats["removed"] += len(removed)
    return content, bool(removed)


# ───────────────────────────── card builders ─────────────────────────────

def subject_card(href, name, icon):
    return (
        f'        <div class="subject-card" onclick="window.location.href=\'{js_href(href)}\'">\n'
        f'            <i class="{icon}"></i>\n'
        f'            <span>{html.escape(name, quote=False)}</span>\n'
        f'        </div>\n\n'
    )


def platform_button(href, name, icon):
    return (
        f'        <button onclick="window.location.href=\'{js_href(href)}\'">\n'
        f'            <i class="{icon}"></i>\n'
        f'            <div class="platform-name">{html.escape(name, quote=False)}</div>\n'
        f'            <div class="platform-description">Interactive video lectures and practice tests</div>\n'
        f'        </button>\n\n'
    )


def icon_for(kind):
    if kind == "top":  # platform cards on 00x12345.html
        return "fas fa-dna"
    return FOLDER_ICON if kind == "folder" else random.choice(MEDICAL_ICONS)


def insert_cards(content, entries):
    """Insert cards in the right container (platform-selector grid or main)."""
    sel = re.search(r'<div\b[^>]*class="[^"]*platform-selector[^"]*"[^>]*>', content)
    if sel:
        close = matching_close(content, sel.end(), "div")
        if close != -1:
            idx = content.rfind("</div>", 0, close)
            line_start = content.rfind("\n", 0, idx) + 1
            if content[line_start:idx].strip() == "":
                idx = line_start
            cards = "".join(platform_button(h, n, icon_for(k)) for _, h, n, k in entries)
            return content[:idx] + "\n" + cards + content[idx:]

    idx = content.rfind("</main>")
    if idx == -1:
        idx = content.rfind("</body>")
    cards = "".join(subject_card(h, n, icon_for(k)) for _, h, n, k in entries)
    return content[:idx] + "\n" + cards + content[idx:]


def make_subjects_html(dirpath, folder_name, cards_html):
    """Create a brand-new subjects.html using the standard template."""
    prefix = rel_prefix(dirpath)
    title = html.escape(folder_name.upper())
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>{title} Subjects - NEXTPULSE | NEET PG Video Lectures</title>
    <meta name="description" content="Access {title} NEET PG video lectures across all medical subjects.">
    <link rel="stylesheet" href="{prefix}styles.css">
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css">
    <script src="{prefix}access-control.js"></script>
    <script src="/ads-loader.js" defer></script>
</head>
<body>
    <script>
        if (!accessControl.initProtectedPage()) {{ throw new Error('Access denied - redirecting to index.html'); }}
    </script>
    <header>
        <div class="header-content">
            <button onclick="history.back()" style="position: fixed; top: 20px; left: 20px; background: transparent; color: white; border: none; padding: 10px; cursor: pointer; z-index: 1001; font-size: 20px;">
                <i class="fas fa-arrow-left"></i>
            </button>
            <h1>{title} Subjects</h1>
            <p class="header-subtitle">Expert Faculty Video Lectures</p>
            <div class="search-bar">
                <i class="fas fa-search"></i>
                <input type="text" placeholder="Search subjects..." id="searchInput">
            </div>
        </div>
    </header>
    <main>
{cards_html}    </main>
    <script>
        document.getElementById('searchInput').addEventListener('input', function(e) {{
            const query = e.target.value.toLowerCase();
            const subjects = document.querySelectorAll('.subject-card');
            subjects.forEach(subject => {{
                const text = subject.textContent.toLowerCase();
                subject.style.display = text.includes(query) ? 'block' : 'none';
            }});
        }});
    </script>
    <script src="{prefix}stream-player-utils.js"></script>
    <script src="{prefix}theme.js"></script>
    <nav class="bottom-nav">
        <a href="{prefix}appx.html" class="active"><i class="fas fa-lightbulb"></i><span>Home</span></a>
        <a href="{prefix}00x12345.html"><i class="fas fa-play-circle"></i><span>Videos</span></a>
        <a href="{prefix}searchx.html"><i class="fas fa-search"></i><span>Search</span></a>
        <a href="{prefix}quizx/index.html"><i class="fas fa-question-circle"></i><span>Q Bank</span></a>
    </nav>
</body>
</html>
"""


# ───────────────────────────── folder scanning ─────────────────────────────

_content_cache = {}


def html_files_in(dirpath):
    return sorted(
        (f for f in os.listdir(dirpath)
         if f.lower().endswith(".html") and f != SUBJECTS
         and os.path.isfile(os.path.join(dirpath, f))),
        key=natural_key,
    )


def child_dirs(dirpath):
    return sorted(
        (d for d in os.listdir(dirpath)
         if os.path.isdir(os.path.join(dirpath, d))
         and not d.startswith(".")
         and not is_test(d)),
        key=natural_key,
    )


def has_content(dirpath):
    """A folder has content if it holds lecture .html files, or any
    (non-test) sub-folder below it does."""
    if dirpath not in _content_cache:
        _content_cache[dirpath] = bool(html_files_in(dirpath)) or any(
            has_content(os.path.join(dirpath, d)) for d in child_dirs(dirpath)
        )
    return _content_cache[dirpath]


def all_folders_bottom_up(root):
    out = []
    for d in child_dirs(root):
        out.extend(all_folders_bottom_up(os.path.join(root, d)))
    out.append(root)
    return out


def to_rel(path):
    return os.path.normpath(path).replace("\\", "/")


def process_folder(dirpath, is_root):
    rel_dir = to_rel(dirpath)
    subjects_path = os.path.join(dirpath, SUBJECTS)
    exists = os.path.isfile(subjects_path)

    # expected cards: (target-path, href, display-name, kind)  folders first
    expected = []
    if not is_root:  # top-level folders are linked from 00x12345.html instead
        for d in child_dirs(dirpath):
            if has_content(os.path.join(dirpath, d)):
                expected.append((f"{rel_dir}/{d}/{SUBJECTS}", f"{d}/{SUBJECTS}", d, "folder"))
    for f in html_files_in(dirpath):
        expected.append((f"{rel_dir}/{f}", f, f[:-5], "file"))

    if not exists:
        if not expected:
            return
        print(f"\nCREATING {subjects_path}")
        cards = "".join(subject_card(h, n, icon_for(k)) for _, h, n, k in expected)
        write(subjects_path, make_subjects_html(rel_dir, os.path.basename(dirpath), cards))
        _listdir_cache.pop(rel_dir, None)
        _listdir_cache.setdefault(rel_dir, set()).add(SUBJECTS)
        for _, h, _, _ in expected:
            print(f"  + {h}")
        print(f"  -> Created with {len(expected)} card(s)")
        stats["created"] += 1
        stats["added"] += len(expected)
        return

    content = read(subjects_path)
    content, changed = remove_broken_cards(content, rel_dir, subjects_path)
    referenced = referenced_targets(content, rel_dir)
    missing = [e for e in expected if e[0] not in referenced]
    if missing:
        print(f"\nUPDATING {subjects_path}")
        content = insert_cards(content, missing)
        for _, h, _, _ in missing:
            print(f"  + {h}")
        print(f"  -> Added {len(missing)} card(s)")
        stats["added"] += len(missing)
        changed = True
    if changed:
        write(subjects_path, content)
        stats["updated"] += 1
    else:
        print(f"OK {subjects_path}")


def process_home_page(root):
    if not os.path.isfile(HOME_PAGE):
        print(f"\n{HOME_PAGE} not found - skipped.")
        return
    content = read(HOME_PAGE)
    content, changed = remove_broken_cards(content, "", HOME_PAGE)
    referenced = referenced_targets(content, "")
    missing = []
    for d in child_dirs(root):
        if not has_content(os.path.join(root, d)):
            continue
        target = f"{ROOT_NAME}/{d}/{SUBJECTS}"
        if target not in referenced:
            missing.append((target, f"./{target}", d, "top"))
    if missing:
        print(f"\nUPDATING {HOME_PAGE}")
        for _, h, _, _ in missing:
            print(f"  + {h}")
        content = insert_cards(content, missing)
        print(f"  -> Added {len(missing)} card(s)")
        stats["added"] += len(missing)
        changed = True
    if changed:
        write(HOME_PAGE, content)
        stats["updated"] += 1
    else:
        print(f"OK {HOME_PAGE}")


def main():
    # always work from the folder this script lives in (frontend/)
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    if not os.path.isdir(ROOT_NAME):
        print(f"Folder '{ROOT_NAME}' not found next to fix_subjects.py.")
        return
    print(f"Scanning '{ROOT_NAME}/'" + ("  [DRY RUN - nothing will be saved]" if DRY_RUN else ""))
    print("=" * 60)
    for folder in all_folders_bottom_up(ROOT_NAME):
        process_folder(folder, is_root=(to_rel(folder) == ROOT_NAME))
    process_home_page(ROOT_NAME)
    print("\n" + "=" * 60)
    print(
        f"Done. created {stats['created']} | updated {stats['updated']} | "
        f"cards added {stats['added']} | broken cards removed {stats['removed']}"
        + ("  (DRY RUN)" if DRY_RUN else "")
    )


if __name__ == "__main__":
    main()

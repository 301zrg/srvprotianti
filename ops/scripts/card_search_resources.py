#!/usr/bin/env python3
"""Versioned card-search snapshots: import, check, diff, activate and roll back.

Python standard library only. The tool never touches the engine or card-catalog
resources, never reads private configuration and never downloads from a floating
upstream: modern snapshots are imported from a local KoishiPro directory, history
snapshots from a locked 1103 environment directory, and the initial baseline is
installed from the commit pinned in ops/versions.json.

Layout of the data directory (default plugins/card-search/data, git-ignored):

  active.json                 pointer read by the plugin (written atomically)
  modern/<version>/           cards.{zh,ja,en,ko}.cdb + manifest.json
  history/<revision>/         1103 environment copy + card-search.json
  reports/                    diff reports and pending-review.json
  journal.jsonl               append-only action log
  .lock                       exclusive lock while a command mutates the directory
"""

import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import unicodedata
import uuid
from datetime import datetime, timezone
from pathlib import Path

FORMAT = 1
INDEX_FORMAT = 1
LANGS = ("zh", "ja", "en", "ko")
FALLBACK_ORDER = ("zh", "en", "ja", "ko")
LOCALES = {"zh": "zh-CN", "ja": "ja-JP", "en": "en-US", "ko": "ko-KR"}
DATAS_COLUMNS = ("id", "ot", "alias", "setcode", "type", "atk", "def", "level", "race", "attribute", "category")
TEXT_COLUMNS = ("id", "name", "desc") + tuple(f"str{index}" for index in range(1, 17))
UINT32_MAX = 4294967295
TYPE_MONSTER = 0x1
TYPE_SPELL = 0x2
TYPE_TRAP = 0x4
TYPE_TOKEN = 0x4000
TYPE_PENDULUM = 0x1000000
TYPE_LINK = 0x4000000
EXTRA_MASK = 0x40 | 0x2000 | 0x800000 | 0x4000000
MAX_ALIAS_DEPTH = 8
STATUSES = ("forbidden", "limited", "semi", "unlimited", "outside", "token")
SEPARATOR = "-" * 30
SHA256_HEX = re.compile(r"[0-9a-f]{64}")
VERSION_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
LFS_POINTER = b"version https://git-lfs.github.com/spec/v1"
LOCK_STALE_SECONDS = 2 * 3600


class CardSearchError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise CardSearchError(message)


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256_file(path):
    value = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            value.update(part)
    return value.hexdigest()


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json_atomic(path, value):
    path = Path(path)
    temporary = path.with_name(f".{path.name}.{uuid.uuid4().hex}.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def checked_version_id(value, kind="version"):
    require(isinstance(value, str) and VERSION_ID.fullmatch(value), f"Invalid {kind} id: {value!r}")
    return value


def normalize_text(value):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", value or ""))


def normalize_name(value):
    text = unicodedata.normalize("NFKC", value or "").lower()
    return "".join(ch for ch in text if unicodedata.category(ch)[0] not in ("P", "S", "Z", "C"))


def normalize_effect(value):
    text = unicodedata.normalize("NFKC", value or "").lower()
    chars = [ch if unicodedata.category(ch)[0] in ("L", "N", "M") else " " for ch in text]
    return re.sub(r" +", " ", "".join(chars)).strip()


SPLIT_TEXT_RE = re.compile(r"^(\u30101103[^\n]*\u3011|\[1103[^\n]*\])\n([\s\S]*?)\n-{30}\n(\u3010[^\n]*\u3011|\[[^\n]*\])\n([\s\S]*)$")


def split_active_text(value):
    desc = (value or "").replace("\r\n", "\n").replace("\r", "\n")
    match = SPLIT_TEXT_RE.match(desc)
    return match.group(2) if match else desc


def classify_zone(card_type):
    value = int(card_type or 0)
    if (value & TYPE_MONSTER) and (value & EXTRA_MASK):
        return "extra"
    if value & TYPE_MONSTER:
        return "monster"
    if value & TYPE_SPELL:
        return "spell"
    if value & TYPE_TRAP:
        return "trap"
    return None


def decode_stats(card_type, atk, def_val, level, race, attribute):
    t = int(card_type or 0)
    monster = (t & TYPE_MONSTER) != 0
    link = (t & TYPE_LINK) != 0
    pendulum = (t & TYPE_PENDULUM) != 0
    lv = int(level or 0) & 0xFFFFFFFF
    return {
        "atk": atk if monster else None,
        "def": def_val if (monster and not link) else None,
        "link_marker": def_val if (monster and link) else None,
        "level": (lv & 0xFF) if monster else None,
        "lscale": ((lv >> 24) & 0xFF) if (monster and pendulum) else None,
        "rscale": ((lv >> 16) & 0xFF) if (monster and pendulum) else None,
        "race": race if monster else None,
        "attribute": attribute if monster else None,
    }


# --------------------------------------------------------------------------- CDB access

@contextlib.contextmanager
def open_cdb(path):
    uri = Path(path).resolve().as_uri() + "?mode=ro&immutable=1"
    connection = sqlite3.connect(uri, uri=True)
    try:
        connection.execute("PRAGMA query_only = ON")
        yield connection
    finally:
        connection.close()


def check_cdb_file(path, label):
    """Structural checks shared by modern and history imports. Returns a summary dict."""
    path = Path(path)
    require(path.is_file(), f"Missing database: {label}")
    with path.open("rb") as stream:
        header = stream.read(128)
    require(not header.startswith(LFS_POINTER), f"Database is a Git LFS pointer: {label}")
    require(header.startswith(b"SQLite format 3\x00"), f"Not a SQLite file: {label}")
    try:
        with open_cdb(path) as db:
            require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], f"SQLite quick_check failed: {label}")
            for table, columns in (("datas", DATAS_COLUMNS), ("texts", TEXT_COLUMNS)):
                found = [row[1] for row in db.execute(f"PRAGMA table_info({table})")]
                missing = [column for column in columns if column not in found]
                require(not missing, f"Schema of {label} lacks {table}.{','.join(missing)}")
            invalid = db.execute(
                "SELECT COUNT(*) FROM datas WHERE typeof(id) <> 'integer' OR id < 1 OR id > ? "
                "OR typeof(alias) <> 'integer' OR alias < 0 OR alias > ? OR typeof(type) <> 'integer'",
                (UINT32_MAX, UINT32_MAX)).fetchone()[0]
            require(invalid == 0, f"{label} has {invalid} datas rows with invalid id/alias/type")
            invalid_text = db.execute(
                "SELECT COUNT(*) FROM texts WHERE typeof(id) <> 'integer' OR id < 1 OR id > ?", (UINT32_MAX,)).fetchone()[0]
            require(invalid_text == 0, f"{label} has {invalid_text} texts rows with invalid id")
            datas = db.execute("SELECT COUNT(*) FROM datas").fetchone()[0]
            texts = db.execute("SELECT COUNT(*) FROM texts").fetchone()[0]
            require(datas > 0 and texts > 0, f"{label} is empty")
            orphan_texts = db.execute("SELECT COUNT(*) FROM texts t WHERE NOT EXISTS (SELECT 1 FROM datas d WHERE d.id = t.id)").fetchone()[0]
            no_text = db.execute("SELECT COUNT(*) FROM datas d WHERE NOT EXISTS (SELECT 1 FROM texts t WHERE t.id = d.id)").fetchone()[0]
            empty_names = db.execute(
                "SELECT COUNT(*) FROM datas d LEFT JOIN texts t ON t.id = d.id WHERE t.name IS NULL OR TRIM(t.name) = ''").fetchone()[0]
            aliases = db.execute("SELECT COUNT(*) FROM datas WHERE alias <> 0").fetchone()[0]
            self_alias = db.execute("SELECT COUNT(*) FROM datas WHERE alias = id").fetchone()[0]
            dangling = db.execute(
                "SELECT COUNT(*) FROM datas d WHERE d.alias <> 0 AND NOT EXISTS (SELECT 1 FROM datas a WHERE a.id = d.alias)").fetchone()[0]
            tokens = db.execute("SELECT COUNT(*) FROM datas WHERE (type & ?) <> 0", (TYPE_TOKEN,)).fetchone()[0]
    except sqlite3.Error as error:
        raise CardSearchError(f"SQLite read failed for {label}: {error}") from error
    require(self_alias == 0, f"{label} has {self_alias} rows whose alias is themselves")
    return {"bytes": path.stat().st_size, "sha256": sha256_file(path), "datas": datas, "texts": texts,
            "aliases": aliases, "danglingAliases": dangling, "tokens": tokens,
            "emptyNames": empty_names, "textsWithoutData": orphan_texts, "datasWithoutText": no_text}


def read_all_rows(path):
    """id -> (datas tuple without id, texts tuple without id or None)."""
    with open_cdb(path) as db:
        texts = {row[0]: row[1:] for row in db.execute("SELECT " + ",".join(TEXT_COLUMNS) + " FROM texts")}
        rows = {}
        for row in db.execute("SELECT " + ",".join(DATAS_COLUMNS) + " FROM datas"):
            rows[row[0]] = (row[1:], texts.get(row[0]))
    return rows


def parse_banlist(text, section):
    """Return {id: limit} for the named !section of an lflist.conf."""
    entries = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("!"):
            if entries is not None:
                break
            if line[1:].strip() == section:
                entries = {}
            continue
        if entries is None:
            continue
        parts = line.split()
        if len(parts) >= 2 and parts[0].isdigit() and parts[1].isdigit():
            code, limit = int(parts[0]), int(parts[1])
            require(0 <= limit <= 3, f"Banlist limit out of range for {code}")
            entries[code] = limit
    require(entries, f"Banlist section !{section} is missing or empty")
    return entries


def desc_is_dual(desc):
    return bool(desc) and desc.startswith(("【1103", "[1103")) and SEPARATOR in desc


def post_errata_segment(desc):
    """Text after the separator, without its heading line (history dual-segment cards)."""
    if not desc_is_dual(desc):
        return None
    tail = desc.split(SEPARATOR, 1)[1].lstrip("\r\n")
    lines = tail.split("\n", 1)
    return lines[1] if len(lines) > 1 else ""


# --------------------------------------------------------------------------- data directory

class DataDirectory:
    def __init__(self, root):
        self.root = Path(root).absolute()

    @property
    def active_path(self):
        return self.root / "active.json"

    def modern_dir(self, version):
        return self.root / "modern" / checked_version_id(version)

    def history_dir(self, revision):
        return self.root / "history" / checked_version_id(revision, "history revision")

    def index_dir(self, modern_version, history_revision):
        m = checked_version_id(modern_version, "modern version")
        h = checked_version_id(history_revision, "history revision")
        return self.root / "indexes" / f"{m}__{h}"

    @property
    def reports(self):
        return self.root / "reports"

    def read_active(self):
        if not self.active_path.is_file():
            return {"format": FORMAT, "modern": {"current": None, "previous": None},
                    "history": {"current": None, "previous": None}}
        value = read_json(self.active_path)
        require(value.get("format") == FORMAT, "Unsupported active.json format")
        for kind in ("modern", "history"):
            value.setdefault(kind, {"current": None, "previous": None})
        return value

    def journal(self, action, **fields):
        self.root.mkdir(parents=True, exist_ok=True)
        with (self.root / "journal.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps({"at": now(), "action": action, **fields}, ensure_ascii=False) + "\n")

    @contextlib.contextmanager
    def lock(self):
        self.root.mkdir(parents=True, exist_ok=True)
        path = self.root / ".lock"
        try:
            descriptor = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            age = datetime.now().timestamp() - path.stat().st_mtime
            hint = " The lock looks stale; confirm no other card-search command is running, then delete it." if age > LOCK_STALE_SECONDS else ""
            raise CardSearchError(f"Another card-search resource command holds {path.name}.{hint}") from None
        try:
            os.write(descriptor, f"{os.getpid()} {now()}\n".encode())
            os.close(descriptor)
            yield
        finally:
            with contextlib.suppress(OSError):
                path.unlink()

    def new_staging(self, parent):
        staging = self.root / parent / f".staging-{uuid.uuid4().hex}"
        staging.mkdir(parents=True)
        return staging

    def publish(self, staging, final):
        """Atomically expose a fully validated staging directory."""
        require(not final.exists(), f"Version already exists: {final.name}")
        os.rename(staging, final)


def discard(path):
    def retry(function, target, _error):
        os.chmod(target, 0o777)
        function(target)
    if Path(path).exists():
        shutil.rmtree(path, onerror=retry)


# --------------------------------------------------------------------------- modern snapshot

def modern_version_id(file_info, label):
    combined = sha256_bytes("|".join(f"{lang}:{file_info[lang]['sha256']}" for lang in LANGS).encode())
    return checked_version_id(f"modern-{label}-{combined[:8]}")


def validate_modern_files(directory, manifest=None, min_coverage=0.9):
    """Check four cards.<lang>.cdb files; compare with the manifest when one is given."""
    directory = Path(directory)
    info, warnings, ids = {}, [], {}
    for lang in LANGS:
        path = directory / f"cards.{lang}.cdb"
        info[lang] = check_cdb_file(path, f"{directory.name}/cards.{lang}.cdb")
        with open_cdb(path) as db:
            ids[lang] = {row[0] for row in db.execute("SELECT id FROM datas")}
    union = set().union(*ids.values())
    for lang in LANGS:
        coverage = len(ids[lang]) / len(union)
        require(coverage >= min_coverage, f"{lang} covers only {coverage:.1%} of the language union (< {min_coverage:.0%})")
        info[lang]["missingFromUnion"] = len(union - ids[lang])
        info[lang]["extraVsZh"] = len(ids[lang] - ids["zh"])
        if info[lang]["danglingAliases"]:
            warnings.append(f"{lang}: {info[lang]['danglingAliases']} alias values point to ids absent from that database")
        if info[lang]["emptyNames"]:
            warnings.append(f"{lang}: {info[lang]['emptyNames']} rows have an empty name")
    if manifest is not None:
        for lang in LANGS:
            expected = manifest["files"][lang]
            require(expected["bytes"] == info[lang]["bytes"] and expected["sha256"] == info[lang]["sha256"],
                    f"cards.{lang}.cdb differs from its manifest")
    return info, union, warnings


def import_modern(data, source, label=None, redistribution=None, min_coverage=0.9):
    source = Path(source).absolute()
    require(source.is_dir(), "Modern source must be a directory containing zh-CN/ja-JP/en-US/ko-KR/cards.cdb")
    require(not source.name.startswith("1103_"), "Refusing a 1103_ history directory as the modern source")
    files = {}
    for lang in LANGS:
        path = source / LOCALES[lang] / "cards.cdb"
        require(path.is_file(), f"Missing modern source file: {LOCALES[lang]}/cards.cdb")
        files[lang] = path
    label = label or datetime.now(timezone.utc).strftime("%Y%m%d")
    require(re.fullmatch(r"[A-Za-z0-9.]{1,24}", label) is not None, "Label must be 1-24 letters, digits or dots")
    with data.lock():
        staging = data.new_staging("modern")
        try:
            for lang in LANGS:
                shutil.copyfile(files[lang], staging / f"cards.{lang}.cdb")
            info, union, warnings = validate_modern_files(staging, None, min_coverage)
            version = modern_version_id(info, label)
            final = data.modern_dir(version)
            sibling = source.parent / "update-koishipro" / "version.txt"
            source_version = sibling.read_text(encoding="utf-8", errors="replace").strip() if sibling.is_file() else None
            manifest = {
                "format": FORMAT, "kind": "modern", "version": version, "importedAt": now(),
                "source": {
                    "description": "KoishiPro locales/<locale>/cards.cdb (modern four-language set)",
                    "directory": source.name if source.name != "locales" else source.parent.name + "/locales",
                    "bundleVersionFile": source_version,
                    "fileModifiedAt": {lang: datetime.fromtimestamp(files[lang].stat().st_mtime, timezone.utc).isoformat(timespec="seconds")
                                       for lang in LANGS},
                },
                "redistribution": redistribution or "UNVERIFIED: maintainer has not confirmed redistribution terms for this snapshot",
                "files": {lang: {"file": f"cards.{lang}.cdb", **{key: info[lang][key] for key in
                                 ("bytes", "sha256", "datas", "texts", "aliases", "danglingAliases", "tokens", "emptyNames",
                                  "missingFromUnion", "extraVsZh")}} for lang in LANGS},
                "unionIds": len(union), "warnings": warnings,
            }
            if final.exists():
                existing = read_json(final / "manifest.json")
                require(all(existing["files"][lang]["sha256"] == info[lang]["sha256"] for lang in LANGS),
                        f"Version {version} exists with different content")
                discard(staging)
                data.journal("import-modern-noop", version=version)
                return {"version": version, "alreadyImported": True, "warnings": warnings}
            write_json_atomic(staging / "manifest.json", manifest)
            data.publish(staging, final)
        except BaseException:
            discard(staging)
            raise
        data.journal("import-modern", version=version, unionIds=len(union))
    return {"version": version, "alreadyImported": False, "unionIds": len(union), "warnings": warnings,
            "redistribution": manifest["redistribution"]}


# --------------------------------------------------------------------------- history snapshot

def validate_history_directory(directory):
    """Verify a 1103 environment directory against its own manifest. Returns (manifest, details)."""
    directory = Path(directory)
    manifest_path = directory / "manifest.json"
    require(manifest_path.is_file(), "History directory has no manifest.json")
    manifest = read_json(manifest_path)
    revision = checked_version_id(manifest.get("revision"), "history revision")
    require(manifest.get("environment") and manifest.get("banlist"), "History manifest lacks environment/banlist")
    lflist = directory / "lflist.conf"
    require(lflist.is_file() and sha256_file(lflist) == manifest.get("banlistSha256"), "lflist.conf differs from manifest")
    banlist = parse_banlist(lflist.read_text(encoding="utf-8-sig"), manifest["banlist"])
    summaries, datas_hash, errata_ids = {}, None, {}
    for lang in LANGS:
        entry = manifest.get("locales", {}).get(LOCALES[lang])
        require(entry is not None, f"History manifest lacks locale {LOCALES[lang]}")
        path = directory / LOCALES[lang] / "cards.cdb"
        summary = check_cdb_file(path, f"{revision}/{LOCALES[lang]}/cards.cdb")
        require(summary["bytes"] == entry["cardsBytes"] and summary["sha256"] == entry["cardsSha256"],
                f"{LOCALES[lang]}/cards.cdb differs from manifest")
        strings = directory / LOCALES[lang] / "strings.conf"
        require(strings.is_file() and sha256_file(strings) == entry["stringsSha256"], f"{LOCALES[lang]}/strings.conf differs from manifest")
        require(summary["datas"] == summary["texts"] == manifest["cardCount"],
                f"{LOCALES[lang]} row count differs from manifest cardCount")
        require(summary["emptyNames"] == 0, f"{LOCALES[lang]} history database has empty names")
        require(summary["danglingAliases"] == 0, f"{LOCALES[lang]} history database has dangling aliases")
        with open_cdb(path) as db:
            rows = db.execute("SELECT " + ",".join(DATAS_COLUMNS) + " FROM datas ORDER BY id").fetchall()
            digest = sha256_bytes(json.dumps(rows).encode())
            errata_ids[lang] = {row[0] for row in db.execute("SELECT id, desc FROM texts") if desc_is_dual(row[1])}
        require(datas_hash in (None, digest), "History databases differ in datas across languages")
        datas_hash = digest
        summary["errataRawIds"] = len(errata_ids[lang])
        summaries[lang] = summary
    consistent = len({frozenset(value) for value in errata_ids.values()}) == 1
    with open_cdb(directory / LOCALES["zh"] / "cards.cdb") as db:
        pool = {row[0]: row[1] for row in db.execute("SELECT id, alias FROM datas")}
    outside = sorted(code for code in banlist if code not in pool)
    warnings = []
    if not consistent:
        warnings.append("Dual-segment (errata) card sets differ between languages")
    if outside:
        warnings.append(f"{len(outside)} banlist entries are not pool cards")
    canonical_errata = {pool[code] or code for code in errata_ids["zh"]}
    details = {"revision": revision, "poolCards": len(pool), "banlistEntries": len(banlist), "files": summaries,
               "errataRawIds": len(errata_ids["zh"]), "errataCanonicalCards": len(canonical_errata),
               "errataConsistentAcrossLanguages": consistent, "warnings": warnings}
    return manifest, details


def import_history(data, source):
    source = Path(source).absolute()
    require(source.is_dir(), "History source must be a 1103 environment directory")
    with data.lock():
        manifest, details = validate_history_directory(source)
        revision = manifest["revision"]
        final = data.history_dir(revision)
        manifest_sha = sha256_file(source / "manifest.json")
        if final.exists():
            existing = read_json(final / "card-search.json")
            require(existing.get("manifestSha256") == manifest_sha, f"History revision {revision} exists with different content")
            data.journal("import-history-noop", revision=revision)
            return {"revision": revision, "alreadyImported": True, **details}
        staging = data.new_staging("history")
        try:
            for name in ("manifest.json", "lflist.conf"):
                shutil.copyfile(source / name, staging / name)
            for lang in LANGS:
                (staging / LOCALES[lang]).mkdir()
                for name in ("cards.cdb", "strings.conf"):
                    shutil.copyfile(source / LOCALES[lang] / name, staging / LOCALES[lang] / name)
            write_json_atomic(staging / "card-search.json", {
                "format": FORMAT, "kind": "history", "revision": revision, "manifestSha256": manifest_sha,
                "importedAt": now(), "banlist": manifest["banlist"], "banlistProtocolHash": manifest.get("banlistProtocolHash"),
                "poolCards": details["poolCards"], "errataRawIds": details["errataRawIds"],
                "errataCanonicalCards": details["errataCanonicalCards"], "warnings": details["warnings"]})
            validate_history_directory(staging)  # the copy must verify too
            data.publish(staging, final)
        except BaseException:
            discard(staging)
            raise
        data.journal("import-history", revision=revision, poolCards=details["poolCards"])
    return {"revision": revision, "alreadyImported": False, **details}


# --------------------------------------------------------------------------- verification of stored versions

def check_modern_version(data, version, min_coverage=0.9):
    directory = data.modern_dir(version)
    require((directory / "manifest.json").is_file(), f"Modern version not found: {version}")
    manifest = read_json(directory / "manifest.json")
    require(manifest.get("kind") == "modern" and manifest.get("version") == version, "Modern manifest does not match its directory")
    info, union, warnings = validate_modern_files(directory, manifest, min_coverage)
    return {"version": version, "unionIds": len(union), "warnings": warnings,
            "redistribution": manifest.get("redistribution"), "files": {lang: info[lang]["datas"] for lang in LANGS}}


def check_history_version(data, revision):
    directory = data.history_dir(revision)
    require((directory / "card-search.json").is_file(), f"History revision not found: {revision}")
    marker = read_json(directory / "card-search.json")
    manifest, details = validate_history_directory(directory)
    require(marker.get("manifestSha256") == sha256_file(directory / "manifest.json"), "History manifest changed after import")
    require(manifest["revision"] == revision, "History manifest does not match its directory")
    return details


def modern_pool_coverage(data, version, revision):
    """Pool raw ids missing from the modern zh database (informational)."""
    with open_cdb(data.history_dir(revision) / LOCALES["zh"] / "cards.cdb") as db:
        pool = {row[0] for row in db.execute("SELECT id FROM datas")}
    with open_cdb(data.modern_dir(version) / "cards.zh.cdb") as db:
        modern = {row[0] for row in db.execute("SELECT id FROM datas")}
    return sorted(pool - modern)


# --------------------------------------------------------------------------- prebuilt search index

def _read_index_source_rows(cdb_path):
    rows = {}
    with open_cdb(cdb_path) as db:
        for row in db.execute(
            "SELECT d.id, d.alias, d.type, t.name, d.atk, d.def, d.level, d.race, d.attribute, t.desc "
            "FROM datas d LEFT JOIN texts t ON t.id = d.id"
        ):
            code, alias, ctype, name, atk, def_val, level, race, attribute, desc = row
            clean_name = name if isinstance(name, str) and name.strip() else None
            errata = desc_is_dual(desc)
            active_desc = split_active_text(desc) if errata else (desc or "")
            rows[code] = {
                "alias": alias,
                "type": ctype,
                "name": clean_name,
                "errata": errata,
                "stats": decode_stats(ctype, atk, def_val, level, race, attribute),
                "effect": normalize_effect(active_desc),
            }
    return rows


def _pick_name(names, language, fallback_id):
    for candidate in (language, "zh", "en", "ja", "ko"):
        if names.get(candidate):
            return names[candidate], candidate
    return str(fallback_id), None


def _same_artwork(rows_by_lang, frm, to):
    for lang in LANGS:
        a = rows_by_lang[lang].get(frm)
        b = rows_by_lang[lang].get(to)
        if a and b and a["name"] and b["name"]:
            return a["name"] == b["name"] and a["type"] == b["type"]
    return False


def _index_meta_matches(index_path, expected_meta):
    if not index_path.is_file():
        return False
    try:
        with open_cdb(index_path) as db:
            found = dict(db.execute("SELECT key, value FROM meta").fetchall())
        return all(found.get(k) == v for k, v in expected_meta.items())
    except (sqlite3.Error, OSError):
        return False


def index_metadata(data, modern_version, history_revision):
    modern_dir = data.modern_dir(modern_version)
    history_dir = data.history_dir(history_revision)
    modern_manifest = read_json(modern_dir / "manifest.json")
    history_manifest = read_json(history_dir / "manifest.json")
    expected_meta = {
        "indexFormat": str(INDEX_FORMAT),
        "modernVersion": modern_version,
        "historyRevision": history_revision,
        "banlist": history_manifest["banlist"],
        "banlistSha256": history_manifest["banlistSha256"],
    }
    for lang in LANGS:
        expected_meta[f"modern.{lang}.sha256"] = modern_manifest["files"][lang]["sha256"]
        expected_meta[f"modern.{lang}.bytes"] = str(modern_manifest["files"][lang]["bytes"])
        expected_meta[f"history.{lang}.sha256"] = history_manifest["locales"][LOCALES[lang]]["cardsSha256"]
        expected_meta[f"history.{lang}.bytes"] = str(history_manifest["locales"][LOCALES[lang]]["cardsBytes"])

    return expected_meta


def ensure_search_index(data, modern_version, history_revision, *, force=False):
    """Build or verify the prebuilt read-only search-index.sqlite for (modern, history)."""
    check_modern_version(data, modern_version)
    check_history_version(data, history_revision)
    modern_dir = data.modern_dir(modern_version)
    history_dir = data.history_dir(history_revision)
    expected_meta = index_metadata(data, modern_version, history_revision)
    target_dir = data.index_dir(modern_version, history_revision)
    index_path = target_dir / "search-index.sqlite"
    relative_path = f"indexes/{target_dir.name}/search-index.sqlite"
    if not force and _index_meta_matches(index_path, expected_meta):
        return {
            "modern": modern_version,
            "history": history_revision,
            "path": relative_path,
            "bytes": index_path.stat().st_size,
            "sha256": sha256_file(index_path),
            "reused": True,
        }

    modern = {lang: _read_index_source_rows(modern_dir / f"cards.{lang}.cdb") for lang in LANGS}
    history = {lang: _read_index_source_rows(history_dir / LOCALES[lang] / "cards.cdb") for lang in LANGS}
    pool_ids = set(history["zh"].keys())
    require(pool_ids, "History database is empty")
    for lang in LANGS:
        require(set(history[lang].keys()) == pool_ids, f"History language mismatch: {lang}")
    require(modern["zh"], "Modern zh database is empty")

    pool_canonical = {}
    pool_groups = {}
    for raw in pool_ids:
        cur = raw
        for depth in range(MAX_ALIAS_DEPTH + 1):
            alias = history["zh"][cur]["alias"]
            if not alias or alias == cur or alias not in pool_ids or not _same_artwork(history, cur, alias):
                break
            require(depth < MAX_ALIAS_DEPTH, f"Alias cycle detected at {raw}")
            cur = alias
        pool_canonical[raw] = cur
        pool_groups.setdefault(cur, []).append(raw)

    modern_meta = {}
    for lang in LANGS:
        for code, row in modern[lang].items():
            if code not in modern_meta:
                modern_meta[code] = (row["alias"], row["type"])

    def rule_id(raw):
        cur = raw
        for _ in range(MAX_ALIAS_DEPTH + 1):
            alias = history["zh"][cur]["alias"]
            if not alias or alias == cur or alias not in pool_ids:
                return cur
            cur = alias
        raise CardSearchError(f"Alias cycle detected at {raw}")

    banlist = parse_banlist((history_dir / "lflist.conf").read_text(encoding="utf-8-sig"), expected_meta["banlist"])
    limits = {}
    ignored_banlist = 0
    for code, limit in banlist.items():
        if code not in pool_ids:
            ignored_banlist += 1
            continue
        canon = rule_id(code)
        limits[canon] = min(limits[canon], limit) if canon in limits else limit

    by_raw = {}
    card_records = []
    name_records = []
    raw_records = []

    def append_card(cid, *, in_pool, ctype, display_rows, raw_ids, has_errata, limit, name_sources, related_pool_id=None, numeric_only=False):
        names = {}
        eff_raw = {}
        for lang in LANGS:
            row = display_rows[lang].get(cid)
            names[lang] = row["name"] if row else None
            eff_raw[lang] = row["effect"] if row else None
            variants = set()
            for source in name_sources:
                for raw in raw_ids:
                    r = source[lang].get(raw)
                    if r and r["name"]:
                        norm = normalize_name(r["name"])
                        if norm:
                            variants.add(norm)
            for norm in sorted(variants):
                name_records.append((cid, lang, norm))

        disp = {}
        disp_lang = {}
        eff_norm = {}
        eff_lang = {}
        for lang in LANGS:
            d_name, d_lang = _pick_name(names, lang, cid)
            disp[lang] = d_name
            disp_lang[lang] = d_lang
            chosen_lang = next((cand for cand in (lang, *FALLBACK_ORDER) if names.get(cand) and eff_raw.get(cand) is not None), None)
            eff_lang[lang] = chosen_lang
            eff_norm[lang] = eff_raw.get(chosen_lang) if chosen_lang else None

        stats = next((display_rows[lang][cid]["stats"] for lang in LANGS if cid in display_rows[lang]), None)
        deck_eligible = (int(ctype) & TYPE_TOKEN) == 0
        card_status = "outside" if not in_pool else ("token" if not deck_eligible else STATUSES[limit])
        status_order = STATUSES.index(card_status)
        card_records.append((
            cid, 1 if in_pool else 0, 1 if numeric_only else 0, 1 if deck_eligible else 0,
            limit, card_status, status_order, ctype, classify_zone(ctype),
            stats["atk"], stats["def"], stats["level"], stats["lscale"], stats["rscale"], stats["link_marker"],
            stats["race"], stats["attribute"], 1 if has_errata else 0, related_pool_id,
            names["zh"], names["ja"], names["en"], names["ko"],
            disp["zh"], disp["ja"], disp["en"], disp["ko"],
            disp_lang["zh"], disp_lang["ja"], disp_lang["en"], disp_lang["ko"],
            eff_norm["zh"], eff_norm["ja"], eff_norm["en"], eff_norm["ko"],
            eff_lang["zh"], eff_lang["ja"], eff_lang["en"], eff_lang["ko"],
        ))

    for canonical, raw_ids in pool_groups.items():
        for raw in raw_ids:
            by_raw[raw] = canonical
            raw_records.append((raw, canonical))
        ctype = history["zh"][canonical]["type"]
        token = (ctype & TYPE_TOKEN) != 0
        has_errata = any(history[lang][raw]["errata"] for raw in raw_ids for lang in LANGS)
        limit = None if token else limits.get(rule_id(canonical), 3)
        append_card(canonical, in_pool=True, ctype=ctype, display_rows=history, raw_ids=raw_ids,
                    has_errata=has_errata, limit=limit, name_sources=(history, modern))

    modern_groups = {}
    for start in modern_meta.keys():
        if start in by_raw:
            continue
        cur = start
        target = None
        for depth in range(MAX_ALIAS_DEPTH + 1):
            if cur in pool_canonical:
                target = pool_canonical[cur]
                break
            alias = modern_meta[cur][0]
            if not alias or alias == cur or alias not in modern_meta or not _same_artwork(modern, cur, alias):
                break
            require(depth < MAX_ALIAS_DEPTH, f"Alias cycle detected at {start}")
            cur = alias
        if target is not None:
            by_raw[start] = start
            raw_records.append((start, start))
            append_card(start, in_pool=False, ctype=modern_meta[start][1], display_rows=modern, raw_ids=[start],
                        has_errata=False, limit=None, name_sources=(modern,), related_pool_id=target, numeric_only=True)
            continue
        by_raw[start] = cur
        raw_records.append((start, cur))
        modern_groups.setdefault(cur, []).append(start)

    nameless = 0
    for canonical, raw_ids in modern_groups.items():
        ctype = modern_meta[canonical][1]
        append_card(canonical, in_pool=False, ctype=ctype, display_rows=modern, raw_ids=raw_ids,
                    has_errata=False, limit=None, name_sources=(modern,))
        if not any(modern[lang].get(canonical, {}).get("name") for lang in LANGS):
            nameless += 1

    expected_meta["statsJson"] = json.dumps({
        "cards": len(card_records),
        "poolCards": len(pool_groups),
        "poolRawIds": len(pool_ids),
        "modernRawIds": len(modern_meta),
        "banlistEntries": len(banlist),
        "ignoredBanlistEntries": ignored_banlist,
        "namelessCards": nameless,
    }, separators=(",", ":"))

    target_dir.mkdir(parents=True, exist_ok=True)
    tmp_path = target_dir / f".search-index.{uuid.uuid4().hex}.tmp"
    try:
        db = sqlite3.connect(tmp_path)
        try:
            db.execute("PRAGMA journal_mode = OFF")
            db.execute("PRAGMA synchronous = OFF")
            db.execute("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            db.execute(
                "CREATE TABLE cards ("
                "id INTEGER PRIMARY KEY, in_pool INTEGER NOT NULL, numeric_only INTEGER NOT NULL, "
                "deck_eligible INTEGER NOT NULL, limit_count INTEGER, status TEXT NOT NULL, status_order INTEGER NOT NULL, "
                "type INTEGER NOT NULL, zone TEXT, atk INTEGER, def INTEGER, level INTEGER, lscale INTEGER, rscale INTEGER, "
                "link_marker INTEGER, race INTEGER, attribute INTEGER, has_errata_notice INTEGER NOT NULL, "
                "related_pool_card_id INTEGER, "
                "name_zh TEXT, name_ja TEXT, name_en TEXT, name_ko TEXT, "
                "disp_zh TEXT NOT NULL, disp_ja TEXT NOT NULL, disp_en TEXT NOT NULL, disp_ko TEXT NOT NULL, "
                "disp_lang_zh TEXT, disp_lang_ja TEXT, disp_lang_en TEXT, disp_lang_ko TEXT, "
                "effect_zh TEXT, effect_ja TEXT, effect_en TEXT, effect_ko TEXT, "
                "effect_lang_zh TEXT, effect_lang_ja TEXT, effect_lang_en TEXT, effect_lang_ko TEXT)"
            )
            db.execute("CREATE TABLE raw_ids (raw_id INTEGER PRIMARY KEY, card_id INTEGER NOT NULL)")
            db.execute("CREATE TABLE card_names (card_id INTEGER NOT NULL, lang TEXT NOT NULL, norm TEXT NOT NULL)")
            db.executemany("INSERT INTO meta (key, value) VALUES (?, ?)", expected_meta.items())
            db.executemany("INSERT INTO cards VALUES (" + ",".join(["?"] * 39) + ")", card_records)
            db.executemany("INSERT INTO raw_ids (raw_id, card_id) VALUES (?, ?)", raw_records)
            db.executemany("INSERT INTO card_names (card_id, lang, norm) VALUES (?, ?, ?)", name_records)
            db.execute("CREATE INDEX idx_card_names_norm ON card_names(norm, card_id)")
            db.execute("CREATE INDEX idx_card_names_card ON card_names(card_id)")
            db.execute("CREATE INDEX idx_cards_pool_status ON cards(in_pool, status, id)")
            db.commit()
            require(db.execute("PRAGMA quick_check").fetchall() == [("ok",)], "Generated search index failed quick_check")
        finally:
            db.close()
        os.replace(tmp_path, index_path)
    except BaseException:
        with contextlib.suppress(OSError):
            tmp_path.unlink()
        raise

    return {
        "modern": modern_version,
        "history": history_revision,
        "path": relative_path,
        "bytes": index_path.stat().st_size,
        "sha256": sha256_file(index_path),
        "reused": False,
    }


# --------------------------------------------------------------------------- activation / rollback

def switch(data, kind, version, *, rollback=False):
    require(kind in ("modern", "history"), "Kind must be modern or history")
    with data.lock():
        active = data.read_active()
        entry = active[kind]
        if rollback:
            version = entry.get("previous")
            require(version, f"No previous {kind} version to roll back to")
        checker = check_modern_version if kind == "modern" else check_history_version
        result = checker(data, version)
        require(entry.get("current") != version, f"{kind} version is already active: {version}")
        extra = {}
        counterpart = active["history" if kind == "modern" else "modern"].get("current")
        index_entry = None
        if counterpart:
            modern_version = version if kind == "modern" else counterpart
            history_revision = counterpart if kind == "modern" else version
            try:
                missing = modern_pool_coverage(data, modern_version, history_revision)
                extra["poolIdsMissingFromModern"] = len(missing)
            except (OSError, sqlite3.Error, CardSearchError):
                extra["poolIdsMissingFromModern"] = None
            index_entry = ensure_search_index(data, modern_version, history_revision)
        before = entry.get("current")
        active[kind] = {"current": version, "previous": before}
        if index_entry is not None:
            active["index"] = {k: index_entry[k] for k in ("modern", "history", "path", "bytes", "sha256")}
            extra["index"] = active["index"]
        active["updatedAt"] = now()
        write_json_atomic(data.active_path, active)
        data.journal("rollback" if rollback else "activate", kind=kind, version=version, previous=before)
    return {"kind": kind, "current": version, "previous": before, **extra, "warnings": result.get("warnings", [])}


# --------------------------------------------------------------------------- diff report

DATA_FIELDS = DATAS_COLUMNS[1:]
TEXT_FIELDS = TEXT_COLUMNS[1:]


def diff_modern(data, old_version, new_version, history_revision):
    old_dir, new_dir = data.modern_dir(old_version), data.modern_dir(new_version)
    for directory, version in ((old_dir, old_version), (new_dir, new_version)):
        require((directory / "manifest.json").is_file(), f"Modern version not found: {version}")
    history_dir = data.history_dir(history_revision)
    require((history_dir / "card-search.json").is_file(), f"History revision not found: {history_revision}")
    pool_rows, history_texts = None, {}
    for lang in LANGS:
        rows = read_all_rows(history_dir / LOCALES[lang] / "cards.cdb")
        history_texts[lang] = {code: row[1] for code, row in rows.items()}
        if lang == "zh":
            pool_rows = rows
    pool = {code: row[0][DATAS_COLUMNS.index("alias") - 1] for code, row in pool_rows.items()}
    summary = {"languages": {}, "poolTextChanges": 0, "poolDatasChanges": 0, "formatOnly": 0}
    pool_changes, added, removed = [], {}, {}
    for lang in LANGS:
        old_rows, new_rows = read_all_rows(old_dir / f"cards.{lang}.cdb"), read_all_rows(new_dir / f"cards.{lang}.cdb")
        added_ids = sorted(set(new_rows) - set(old_rows))
        removed_ids = sorted(set(old_rows) - set(new_rows))
        added[lang] = [{"id": code, "name": (new_rows[code][1] or [None])[0]} for code in added_ids]
        removed[lang] = [{"id": code, "name": (old_rows[code][1] or [None])[0]} for code in removed_ids]
        changed_non_pool = 0
        for code in sorted(set(old_rows) & set(new_rows)):
            old_data, old_text = old_rows[code]
            new_data, new_text = new_rows[code]
            if old_data == new_data and old_text == new_text:
                continue
            if code not in pool:
                changed_non_pool += 1
                continue
            history_text = history_texts[lang].get(code)
            history_desc = history_text[1] if history_text else None
            post = post_errata_segment(history_desc)
            for index, field in enumerate(DATA_FIELDS):
                if old_data[index] != new_data[index]:
                    summary["poolDatasChanges"] += 1
                    pool_changes.append({"id": code, "lang": lang, "kind": "datas", "field": field,
                                         "old": old_data[index], "new": new_data[index]})
            for index, field in enumerate(TEXT_FIELDS):
                old_value = old_text[index] if old_text else None
                new_value = new_text[index] if new_text else None
                if old_value == new_value:
                    continue
                format_only = normalize_text(old_value) == normalize_text(new_value)
                record = {"id": code, "lang": lang, "kind": "text", "field": field, "old": old_value, "new": new_value,
                          "formatOnly": format_only, "inCanonicalPool": not pool[code]}
                if field == "desc":
                    if post is not None:
                        record["classification"] = ("known-errata-post-matches-new-modern"
                                                    if normalize_text(post) == normalize_text(new_value)
                                                    else "known-errata-post-differs-from-new-modern")
                    else:
                        record["classification"] = "uncovered"
                else:
                    record["classification"] = "uncovered" if post is None else "known-errata-card"
                summary["formatOnly" if format_only else "poolTextChanges"] += 1
                pool_changes.append(record)
        summary["languages"][lang] = {"rowsOld": len(old_rows), "rowsNew": len(new_rows), "added": len(added_ids),
                                      "removed": len(removed_ids), "changedNonPoolRows": changed_non_pool}
    return {"format": FORMAT, "kind": "modern-diff", "generatedAt": now(), "from": old_version, "to": new_version,
            "history": history_revision, "poolRawIds": len(pool), "summary": summary,
            "poolChanges": pool_changes, "added": added, "removed": removed}


def merge_pending(data, report):
    path = data.reports / "pending-review.json"
    pending = read_json(path) if path.is_file() else {"format": FORMAT, "items": {}, "reviewed": []}
    for change in report["poolChanges"]:
        if change.get("formatOnly") or change.get("classification") == "known-errata-post-matches-new-modern":
            continue
        key = f"{change['id']}|{change['lang']}|{change['kind']}|{change['field']}"
        item = pending["items"].get(key)
        if item is None:
            pending["items"][key] = {"id": change["id"], "lang": change["lang"], "kind": change["kind"], "field": change["field"],
                                     "firstSeen": report["to"], "lastSeen": report["to"], "baseline": change["old"],
                                     "latest": change["new"], "classification": change.get("classification")}
        else:
            item.update({"lastSeen": report["to"], "latest": change["new"], "classification": change.get("classification")})
    write_json_atomic(path, pending)
    return pending


def render_markdown(report, pending_total):
    summary = report["summary"]
    lines = [f"# 现代卡库差异报告：{report['from']} → {report['to']}", "",
             f"生成时间 {report['generatedAt']}；1103 成员基准 `{report['history']}`（{report['poolRawIds']} 个原始 ID）。",
             "1103 历史文本为固定制品，本报告只提示现代文本变化，不会自动覆盖旧效果或 Lua。", "",
             "| 语言 | 旧行数 | 新行数 | 新增 | 移除 | 池外变更行 |", "|---|---:|---:|---:|---:|---:|"]
    for lang in LANGS:
        row = summary["languages"][lang]
        lines.append(f"| {lang} | {row['rowsOld']} | {row['rowsNew']} | {row['added']} | {row['removed']} | {row['changedNonPoolRows']} |")
    lines += ["", f"池内成员文本差异 {summary['poolTextChanges']} 项（另有 {summary['formatOnly']} 项仅格式差异，保留在 JSON）；"
              f"datas 差异 {summary['poolDatasChanges']} 项（仅供规则审查，不导入旧环境）。累计待人工审查 {pending_total} 项。", ""]
    groups = {}
    for change in report["poolChanges"]:
        if change.get("formatOnly"):
            continue
        groups.setdefault(change.get("classification") or "datas", []).append(change)
    for name, changes in sorted(groups.items()):
        lines += [f"## {name}（{len(changes)}）", ""]
        for change in changes[:200]:
            old = str(change["old"])[:200].replace("\r", "").replace("\n", "\\n")
            new = str(change["new"])[:200].replace("\r", "").replace("\n", "\\n")
            lines.append(f"- `{change['id']}` {change['lang']} {change['field']}：{old} → {new}")
        if len(changes) > 200:
            lines.append(f"- …其余 {len(changes) - 200} 项见 JSON")
        lines.append("")
    return "\n".join(lines) + "\n"


def run_diff(data, old_version, new_version, history_revision):
    with data.lock():
        report = diff_modern(data, old_version, new_version, history_revision)
        data.reports.mkdir(parents=True, exist_ok=True)
        stem = f"modern-diff-{old_version}--{new_version}"
        write_json_atomic(data.reports / f"{stem}.json", report)
        pending = merge_pending(data, report)
        (data.reports / f"{stem}.md").write_text(render_markdown(report, len(pending["items"])), encoding="utf-8")
        data.journal("diff", old=old_version, new=new_version, history=history_revision,
                     poolTextChanges=report["summary"]["poolTextChanges"])
    return {"report": str(data.reports / f"{stem}.md"), "summary": report["summary"], "pendingTotal": len(pending["items"])}


def acknowledge(data, ids, note):
    with data.lock():
        path = data.reports / "pending-review.json"
        require(path.is_file(), "No pending-review.json yet")
        pending = read_json(path)
        wanted = {str(value) for value in ids}
        moved = [key for key, item in pending["items"].items() if str(item["id"]) in wanted or "all" in wanted]
        for key in moved:
            item = pending["items"].pop(key)
            pending["reviewed"].append({**item, "reviewedAt": now(), "note": note})
        write_json_atomic(path, pending)
        data.journal("ack", count=len(moved), note=note)
    return {"acknowledged": len(moved), "pendingRemaining": len(pending["items"])}


# --------------------------------------------------------------------------- inventory / prune

def list_versions(data):
    def names(kind):
        directory = data.root / kind
        return sorted(item.name for item in directory.iterdir() if item.is_dir() and not item.name.startswith(".")) if directory.is_dir() else []
    return {"modern": names("modern"), "history": names("history")}


def status(data):
    active = data.read_active()
    pending_path = data.reports / "pending-review.json"
    pending = len(read_json(pending_path)["items"]) if pending_path.is_file() else 0
    return {"dataDirectory": str(data.root), "active": active, "available": list_versions(data), "pendingReview": pending}


def prune(data, keep):
    require(isinstance(keep, int) and keep >= 0, "keep must be a non-negative integer")
    removed = []
    with data.lock():
        active = data.read_active()
        for kind in ("modern", "history"):
            protected = {active[kind].get("current"), active[kind].get("previous")}
            versions = [name for name in list_versions(data)[kind] if name not in protected]
            versions.sort(key=lambda name: (data.root / kind / name).stat().st_mtime, reverse=True)
            for name in versions[keep:]:
                discard(data.root / kind / name)
                removed.append(f"{kind}/{name}")
        indexes_dir = data.root / "indexes"
        if indexes_dir.is_dir():
            kept_modern = set(list_versions(data)["modern"])
            kept_history = set(list_versions(data)["history"])
            active_index = active.get("index") or {}
            active_pair = (active_index.get("modern"), active_index.get("history"))
            for item in sorted(indexes_dir.iterdir()):
                if not item.is_dir():
                    continue
                if "__" in item.name:
                    m, h = item.name.split("__", 1)
                    if (m, h) == active_pair or (m in kept_modern and h in kept_history):
                        continue
                discard(item)
                removed.append(f"indexes/{item.name}")
        data.journal("prune", removed=removed)
    return {"removed": removed}


# --------------------------------------------------------------------------- locked baseline

def describe(data, kind, version):
    """Lock entry (paths relative to the resource repo's card-search/ directory) for a stored version."""
    directory = data.modern_dir(version) if kind == "modern" else data.history_dir(version)
    require(directory.is_dir(), f"{kind} version not found: {version}")
    files = []
    for path in sorted(item for item in directory.rglob("*") if item.is_file()):
        relative = path.relative_to(data.root).as_posix()
        files.append({"path": relative, "bytes": path.stat().st_size, "sha256": sha256_file(path)})
    entry = {"version": version, "files": files}
    if kind == "modern":
        entry["manifestSha256"] = sha256_file(directory / "manifest.json")
    else:
        entry["markerSha256"] = sha256_file(directory / "card-search.json")
    return entry


def lock_entries(lock):
    entries = []
    for item in [lock["modern"], lock["history"], *lock.get("candidates", {}).get("history", [])]:
        entries.append(item)
    return entries


def locked_files(versions):
    """Exact public paths allowed in offline releases, independent of runtime state."""
    lock = versions["cardSearch"]
    require(lock.get("format") == 2 and versions["cardSearchSource"]["directory"] == "card-search"
            and re.fullmatch(r"[a-f0-9]{40}", versions["cardSearchSource"]["commit"]), "Invalid card search lock")
    modern = checked_version_id(lock["modern"]["version"])
    history = checked_version_id(lock["history"]["version"])
    require(all("__" not in v and not v.endswith(".") for v in (modern, history)), "Ambiguous resource version")
    expected = {f"modern/{modern}/cards.{lang}.cdb" for lang in LANGS}
    expected.add(f"modern/{modern}/manifest.json")
    expected.update(f"history/{history}/{loc}/{name}" for loc in LOCALES.values() for name in ("cards.cdb", "strings.conf"))
    expected.update(f"history/{history}/{name}" for name in ("manifest.json", "card-search.json", "lflist.conf"))
    index = lock.get("index")
    require(isinstance(index, dict) and index.get("modern") == modern and index.get("history") == history
            and index.get("path") == f"indexes/{modern}__{history}/search-index.sqlite", "Missing or mismatched locked index")
    files = lock["modern"]["files"] + lock["history"]["files"]
    require(len(files) == len(expected) and {row["path"] for row in files} == expected, "Invalid resource inventory")
    return files + [index]


def verify_index(data, lock, path):
    index = lock["index"]
    require(path.is_file() and not path.is_symlink() and path.stat().st_size == index["bytes"]
            and sha256_file(path) == index["sha256"], "Missing or damaged locked SQLite index")
    require(_index_meta_matches(path, index_metadata(data, index["modern"], index["history"])),
            "SQLite metadata differs from locked CDBs")
    with open_cdb(path) as db:
        require(db.execute("SELECT id FROM cards LIMIT 1").fetchone(), "Empty locked SQLite index")


def verify_active(data, lock):
    active = data.read_active()
    require(active.get("index") == lock["index"] and
            all(active[k]["current"] == lock[k]["version"] for k in ("modern", "history")),
            "Active pointer differs from lock; use a coordinated release")


def check_installed(application, versions_path):
    versions = read_json(versions_path)
    if "cardSearch" not in versions:
        return {}
    data = DataDirectory(Path(application) / "plugins/card-search/data")
    lock = versions["cardSearch"]
    for row in locked_files(versions):
        path = data.root / row["path"]
        require(path.is_file() and path.stat().st_size == row["bytes"] and sha256_file(path) == row["sha256"],
                f"Installed resource missing or invalid: {row['path']}")
    verify_index(data, lock, data.root / lock["index"]["path"])
    verify_active(data, lock)
    return lock["index"]


def install_baseline(data, versions_path, source_checkout=None):
    """Install the versions pinned in versions.json; never replaces an existing pointer."""
    versions = read_json(versions_path)
    lock = versions.get("cardSearch")
    require(lock, "versions.json has no cardSearch lock")
    pinned = lock.get("format") != 1 or "index" in lock
    if pinned:
        locked_files(versions)
    source_root = Path(source_checkout).absolute() if source_checkout else None
    if source_root is None:
        raise CardSearchError("Pass --source-checkout (a fixed-commit resource checkout) or use card-search-fetch")
    base = source_root / versions["cardSearchSource"]["directory"]
    installed = []
    with data.lock():
        if pinned and data.active_path.exists():
            verify_active(data, lock)
        for item in lock_entries(lock):
            version = item["version"]
            kind = "modern" if item is lock["modern"] else "history"
            target = data.modern_dir(version) if kind == "modern" else data.history_dir(version)
            # Validate paths against this version, then verify existing data in place.
            # A damaged installed version is refused, never silently overwritten.
            def verify_locked(directory):
                expected = set()
                for file in item["files"]:
                    relative = Path(file["path"])
                    require(not relative.is_absolute() and ".." not in relative.parts and
                            len(relative.parts) > 2 and relative.parts[:2] == (kind, version),
                            f"Unsafe lock path: {file['path']}")
                    local = Path(*relative.parts[2:])
                    require(local not in expected, f"Duplicate lock path: {file['path']}")
                    expected.add(local)
                    origin = directory / local
                    require(origin.is_file(), f"Locked resource missing: {file['path']}")
                    with origin.open("rb") as stream:
                        require(not stream.read(64).startswith(LFS_POINTER), f"Locked resource is an LFS pointer: {file['path']}")
                    require(origin.stat().st_size == file["bytes"] and sha256_file(origin) == file["sha256"],
                            f"Locked resource differs from versions.json: {file['path']}")
                actual = {f.relative_to(directory) for f in directory.rglob("*") if f.is_file()}
                require(actual == expected, f"Unexpected files in {kind}/{version}")
                if kind == "modern":
                    manifest = read_json(directory / "manifest.json")
                    require(sha256_file(directory / "manifest.json") == item["manifestSha256"], "Modern manifest differs from lock")
                    validate_modern_files(directory, manifest)
                else:
                    validate_history_directory(directory)
                    require(sha256_file(directory / "card-search.json") == item["markerSha256"], "History marker differs from lock")
            if pinned:
                verify_locked(base / kind / version)
            if target.exists():
                require(target.is_dir(), f"Installed version is not a directory: {target}")
                verify_locked(target)
                continue
            staging = data.new_staging(kind)
            try:
                for file in item["files"]:
                    relative = Path(file["path"])
                    require(not relative.is_absolute() and ".." not in relative.parts and
                            len(relative.parts) > 2 and relative.parts[:2] == (kind, version),
                            f"Unsafe lock path: {file['path']}")
                    origin = base / relative
                    require(origin.is_file(), f"Locked resource missing: {file['path']}")
                    destination = staging / Path(*relative.parts[2:])
                    destination.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(origin, destination)
                verify_locked(staging)
                data.publish(staging, target)
                installed.append(f"{kind}/{version}")
            except BaseException:
                discard(staging)
                raise
        if pinned:
            index = lock["index"]
            origin = base / index["path"]
            verify_index(data, lock, origin)
            dest = data.root / index["path"]
            if not dest.parent.exists():
                staging = data.new_staging("indexes")
                try:
                    shutil.copyfile(origin, staging / dest.name)
                    verify_index(data, lock, staging / dest.name)
                    data.publish(staging, dest.parent)
                    installed.append(index["path"])
                finally:
                    discard(staging)
            verify_index(data, lock, dest)
        active = data.read_active()
        created = False
        if not data.active_path.is_file():
            modern_ver = lock["modern"]["version"]
            history_rev = lock["history"]["version"]
            index_entry = lock["index"] if pinned else ensure_search_index(data, modern_ver, history_rev)
            active["modern"] = {"current": modern_ver, "previous": None}
            active["history"] = {"current": history_rev, "previous": None}
            active["index"] = {k: index_entry[k] for k in ("modern", "history", "path", "bytes", "sha256")}
            active["updatedAt"] = now()
            write_json_atomic(data.active_path, active)
            created = True
        data.journal("install-baseline", installed=installed, pointerCreated=created)
    return {"installed": installed, "pointerCreated": created, "active": data.read_active()}


def fetch_checkout(versions_path, destination):
    """Fetch the pinned resource commit with LFS into a NEW checkout directory."""
    import importlib
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    ops = importlib.import_module("ops")
    versions = read_json(versions_path)
    source = versions.get("cardSearchSource", {})
    destination = Path(destination).absolute()
    require(not destination.exists(), "Checkout destination must be a new directory")
    repository, commit, directory = source.get("repository", ""), source.get("commit", ""), source.get("directory", "")
    require(re.fullmatch(r"https://github\.com/[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+(?:\.git)?", repository or ""), "Invalid cardSearchSource.repository")
    require(re.fullmatch(r"[0-9a-fA-F]{40}", commit or ""), "cardSearchSource.commit must be a full 40-character commit")
    relative = ops.safe_relative(directory)
    environment = os.environ.copy()
    environment["GIT_LFS_SKIP_SMUDGE"] = "1"
    destination.mkdir(parents=True)
    try:
        for command in (["git", "init", "--quiet"], ["git", "remote", "add", "origin", repository],
                        ["git", "fetch", "--depth=1", "origin", commit], ["git", "checkout", "--detach", commit],
                        ["git", "lfs", "install", "--local"],
                        ["git", "config", "--local", "lfs.storage", str(destination / ".git" / "lfs")],
                        ["git", "lfs", "pull", "origin", f"--include={relative.as_posix()}/**", "--exclude="]):
            ops.run(command, cwd=destination, env=environment)
        if versions.get("cardSearch", {}).get("format") == 2:
            for row in locked_files(versions):
                path = destination / relative / row["path"]
                require(path.is_file() and path.stat().st_size == row["bytes"] and sha256_file(path) == row["sha256"],
                        f"Downloaded resource missing or invalid: {row['path']}")
    except Exception:
        discard(destination)
        raise
    return {"checkout": str(destination), "commit": commit}


# --------------------------------------------------------------------------- CLI

def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", required=True, help="card-search data directory")
    sub = parser.add_subparsers(dest="action", required=True)
    modern = sub.add_parser("import-modern", help="Validate and import a KoishiPro locales directory as a new modern snapshot")
    modern.add_argument("--source", required=True)
    modern.add_argument("--label")
    modern.add_argument("--redistribution-note")
    modern.add_argument("--min-coverage", type=float, default=0.9)
    history = sub.add_parser("import-history", help="Validate and import a locked 1103 environment directory")
    history.add_argument("--source", required=True)
    check = sub.add_parser("check", help="Re-verify one stored version against its manifest")
    check.add_argument("--kind", choices=("modern", "history"), required=True)
    check.add_argument("--version", required=True)
    diff = sub.add_parser("diff", help="Compare two modern snapshots for 1103 members and merge the pending-review list")
    diff.add_argument("--from", dest="old", required=True)
    diff.add_argument("--to", dest="new", required=True)
    diff.add_argument("--history")
    for name in ("activate", "rollback"):
        item = sub.add_parser(name, help=f"{name.capitalize()} the active modern or history pointer")
        item.add_argument("--kind", choices=("modern", "history"), required=True)
        if name == "activate":
            item.add_argument("--version", required=True)
    sub.add_parser("status", help="Show active pointers, stored versions and pending review count")
    ack = sub.add_parser("ack", help="Mark pending diff items as reviewed")
    ack.add_argument("--id", action="append", required=True, help="canonical or raw card id, or 'all'")
    ack.add_argument("--note", default="")
    prune_parser = sub.add_parser("prune", help="Delete old versions that are neither active nor previous")
    prune_parser.add_argument("--keep", type=int, default=1)
    describe_parser = sub.add_parser("describe", help="Print the versions.json lock entry for a stored version")
    describe_parser.add_argument("--kind", choices=("modern", "history"), required=True)
    describe_parser.add_argument("--version", required=True)
    install = sub.add_parser("install-baseline", help="Install the versions pinned in versions.json (pointer created only if absent)")
    install.add_argument("--versions", required=True)
    install.add_argument("--source-checkout")
    fetch = sub.add_parser("fetch", help="Fetch the pinned resource commit (LFS) into a NEW checkout directory")
    fetch.add_argument("--versions", required=True)
    fetch.add_argument("--destination", required=True)
    build_idx = sub.add_parser("build-index", help="Build or verify the prebuilt SQLite search index for active or specified versions")
    build_idx.add_argument("--modern")
    build_idx.add_argument("--history")
    build_idx.add_argument("--force", action="store_true")
    arguments = parser.parse_args(argv)
    data = DataDirectory(arguments.data)
    try:
        if arguments.action == "import-modern":
            result = import_modern(data, arguments.source, arguments.label, arguments.redistribution_note, arguments.min_coverage)
        elif arguments.action == "import-history":
            result = import_history(data, arguments.source)
        elif arguments.action == "check":
            result = (check_modern_version if arguments.kind == "modern" else check_history_version)(data, arguments.version)
        elif arguments.action == "diff":
            history = arguments.history or data.read_active()["history"]["current"]
            require(history, "No history revision: pass --history or activate one first")
            result = run_diff(data, arguments.old, arguments.new, history)
        elif arguments.action == "activate":
            result = switch(data, arguments.kind, arguments.version)
        elif arguments.action == "rollback":
            result = switch(data, arguments.kind, None, rollback=True)
        elif arguments.action == "status":
            result = status(data)
        elif arguments.action == "ack":
            result = acknowledge(data, arguments.id, arguments.note)
        elif arguments.action == "prune":
            result = prune(data, arguments.keep)
        elif arguments.action == "describe":
            result = {"entry": describe(data, arguments.kind, arguments.version)}
        elif arguments.action == "install-baseline":
            result = install_baseline(data, arguments.versions, arguments.source_checkout)
        elif arguments.action == "build-index":
            with data.lock():
                active = data.read_active()
                modern_ver = arguments.modern or active["modern"].get("current")
                history_rev = arguments.history or active["history"].get("current")
                require(modern_ver and history_rev, "Both modern and history versions must be specified or active")
                index_entry = ensure_search_index(data, modern_ver, history_rev, force=arguments.force)
                if active["modern"].get("current") == modern_ver and active["history"].get("current") == history_rev:
                    active["index"] = {k: index_entry[k] for k in ("modern", "history", "path", "bytes", "sha256")}
                    active["updatedAt"] = now()
                    write_json_atomic(data.active_path, active)
                data.journal("build-index", modern=modern_ver, history=history_rev, reused=index_entry["reused"])
            result = {"index": index_entry}
        else:
            result = fetch_checkout(arguments.versions, arguments.destination)
        print(json.dumps({"success": True, "action": arguments.action, **result}, ensure_ascii=False))
    except (CardSearchError, OSError, sqlite3.Error, ValueError, KeyError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

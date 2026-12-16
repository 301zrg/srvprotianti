import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / "scripts"))
import card_search_resources as csr

SEP = csr.SEPARATOR


def make_cdb(path, rows):
    """rows: id -> dict(name, desc, alias, type, atk) ; creates the real two-table CDB schema."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        path.unlink()
    db = sqlite3.connect(path)
    db.execute("CREATE TABLE datas (id integer primary key, ot integer, alias integer, setcode integer, type integer, "
               "atk integer, def integer, level integer, race integer, attribute integer, category integer)")
    db.execute("CREATE TABLE texts (id integer primary key, name text, desc text" + "".join(f", str{i} text" for i in range(1, 17)) + ")")
    for code, row in rows.items():
        db.execute("INSERT INTO datas VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                   (code, 3, row.get("alias", 0), 0, row.get("type", 1), row.get("atk", 1000), row.get("def", 0),
                    row.get("level", 4), row.get("race", 1), row.get("attribute", 1), 0))
        db.execute("INSERT INTO texts VALUES (?,?,?" + ",?" * 16 + ")", (code, row["name"], row.get("desc", "d"), *[""] * 16))
    db.commit()
    db.close()


def modern_rows(lang, extra=None):
    rows = {1001: {"name": f"A-{lang}", "desc": "alpha"}, 1002: {"name": f"B-{lang}", "desc": "beta"},
            1003: {"name": f"C-{lang}", "desc": "gamma", "alias": 1001}}
    rows.update(extra or {})
    return rows


def make_modern_source(root, extra=None, skip=()):
    for lang in csr.LANGS:
        if lang not in skip:
            make_cdb(Path(root) / csr.LOCALES[lang] / "cards.cdb", modern_rows(lang, extra))
    return Path(root)


def make_history_source(root, revision="1103-test-v1", errata=True, cards=None):
    root = Path(root)
    cards = cards or {1001: {}, 1002: {"type": 0x4001}, 1003: {"alias": 1001}}
    manifest = {"environment": "1103-706", "revision": revision, "banlist": "2011.3.1", "banlistProtocolHash": "0x1",
                "cardCount": len(cards), "locales": {}}
    (root).mkdir(parents=True, exist_ok=True)
    lflist = b"#fixture\n!2011.3.1\n1001 1\n1002 0\n"
    (root / "lflist.conf").write_bytes(lflist)
    manifest["banlistSha256"] = csr.sha256_bytes(lflist)
    for lang in csr.LANGS:
        rows = {}
        for code, extra in cards.items():
            desc = "plain"
            if errata and code == 1001:
                desc = f"【1103 X】\nold{lang}\n{SEP}\n【2016 Y】\nnew-{lang}"
            rows[code] = {"name": f"H{code}-{lang}", "desc": desc, **extra}
        directory = root / csr.LOCALES[lang]
        make_cdb(directory / "cards.cdb", rows)
        (directory / "strings.conf").write_text("!system 1 x\n", encoding="utf-8")
        manifest["locales"][csr.LOCALES[lang]] = {
            "cardsSha256": csr.sha256_file(directory / "cards.cdb"), "cardsBytes": (directory / "cards.cdb").stat().st_size,
            "stringsSha256": csr.sha256_file(directory / "strings.conf")}
    (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return root


class ResourceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = csr.DataDirectory(self.root / "data")

    def modern(self, name, extra=None, label="20260101"):
        source = make_modern_source(self.root / name, extra)
        return csr.import_modern(self.data, source, label, "test")["version"]

    def history(self, name="h1", **options):
        source = make_history_source(self.root / name, **options)
        return csr.import_history(self.data, source)["revision"]

    # ---- import
    def test_modern_import_is_idempotent_and_verifiable(self):
        first = self.modern("m1")
        again = csr.import_modern(self.data, self.root / "m1", "20260101", "test")
        self.assertTrue(again["alreadyImported"])
        self.assertEqual(again["version"], first)
        self.assertEqual(csr.check_modern_version(self.data, first)["unionIds"], 3)
        self.assertEqual(csr.list_versions(self.data)["modern"], [first])

    def test_modern_import_refuses_history_directory_missing_language_and_pointer_files(self):
        with self.assertRaises(csr.CardSearchError):
            csr.import_modern(self.data, make_modern_source(self.root / "1103_zh-CN"), "20260101")
        with self.assertRaises(csr.CardSearchError):
            csr.import_modern(self.data, make_modern_source(self.root / "partial", skip=("ko",)), "20260101")
        pointer = make_modern_source(self.root / "pointer")
        (pointer / "ja-JP" / "cards.cdb").write_bytes(csr.LFS_POINTER + b"\noid sha256:00\nsize 1\n")
        with self.assertRaises(csr.CardSearchError):
            csr.import_modern(self.data, pointer, "20260101")
        self.assertEqual(csr.list_versions(self.data)["modern"], [])
        self.assertEqual([item.name for item in (self.data.root / "modern").iterdir()], [])  # no staging leftovers

    def test_modern_import_rejects_low_coverage_and_corrupt_sqlite(self):
        source = make_modern_source(self.root / "thin")
        make_cdb(source / "ja-JP" / "cards.cdb", {1001: {"name": "only"}})
        with self.assertRaises(csr.CardSearchError):
            csr.import_modern(self.data, source, "20260101")
        broken = make_modern_source(self.root / "broken")
        (broken / "en-US" / "cards.cdb").write_bytes(b"SQLite format 3\x00" + b"garbage" * 100)
        with self.assertRaises(csr.CardSearchError):
            csr.import_modern(self.data, broken, "20260101")

    def test_history_import_detects_errata_and_rejects_tampering(self):
        revision = self.history()
        details = csr.check_history_version(self.data, revision)
        self.assertEqual(details["errataRawIds"], 1)
        self.assertEqual(details["errataCanonicalCards"], 1)
        self.assertEqual(details["poolCards"], 3)
        self.assertEqual(details["banlistEntries"], 2)
        tampered = make_history_source(self.root / "h2", revision="1103-test-v2")
        (tampered / "zh-CN" / "cards.cdb").write_bytes((tampered / "zh-CN" / "cards.cdb").read_bytes() + b"\0")
        with self.assertRaises(csr.CardSearchError):
            csr.import_history(self.data, tampered)
        self.assertNotIn("1103-test-v2", csr.list_versions(self.data)["history"])

    def test_history_import_requires_identical_datas_across_languages(self):
        source = make_history_source(self.root / "h3", revision="1103-test-v3")
        make_cdb(source / "ja-JP" / "cards.cdb", {1001: {"name": "a", "atk": 5}, 1002: {"name": "b"}, 1003: {"name": "c", "alias": 1001}})
        manifest = json.loads((source / "manifest.json").read_text())
        manifest["locales"]["ja-JP"]["cardsSha256"] = csr.sha256_file(source / "ja-JP" / "cards.cdb")
        manifest["locales"]["ja-JP"]["cardsBytes"] = (source / "ja-JP" / "cards.cdb").stat().st_size
        (source / "manifest.json").write_text(json.dumps(manifest))
        with self.assertRaises(csr.CardSearchError):
            csr.import_history(self.data, source)

    # ---- activation
    def test_activate_rollback_and_failure_keeps_the_old_pointer(self):
        first, second = self.modern("m1"), self.modern("m2", {1004: {"name": "D"}}, "20260102")
        self.assertEqual(csr.switch(self.data, "modern", first)["current"], first)
        before = (self.data.active_path).read_text()
        result = csr.switch(self.data, "modern", second)
        self.assertEqual((result["current"], result["previous"]), (second, first))
        # corrupt the candidate on disk: activation must fail and leave the pointer alone
        third = self.modern("m3", {1005: {"name": "E"}}, "20260103")
        broken = self.data.modern_dir(third) / "cards.ko.cdb"
        broken.write_bytes(broken.read_bytes() + b"x")
        pointer = self.data.active_path.read_text()
        with self.assertRaises(csr.CardSearchError):
            csr.switch(self.data, "modern", third)
        self.assertEqual(self.data.active_path.read_text(), pointer)
        self.assertNotEqual(before, pointer)
        back = csr.switch(self.data, "modern", None, rollback=True)
        self.assertEqual((back["current"], back["previous"]), (first, second))
        with self.assertRaises(csr.CardSearchError):
            csr.switch(self.data, "modern", first)  # already active

    def test_rollback_without_previous_and_independent_kinds(self):
        version, revision = self.modern("m1"), self.history()
        csr.switch(self.data, "modern", version)
        csr.switch(self.data, "history", revision)
        with self.assertRaises(csr.CardSearchError):
            csr.switch(self.data, "history", None, rollback=True)
        active = self.data.read_active()
        self.assertEqual((active["modern"]["current"], active["history"]["current"]), (version, revision))

    def test_lock_is_exclusive(self):
        with self.data.lock():
            with self.assertRaises(csr.CardSearchError):
                with self.data.lock():
                    pass
        with self.data.lock():
            pass

    # ---- diff
    def test_diff_classifies_pool_changes_and_keeps_pending_across_updates(self):
        revision = self.history()
        old = self.modern("m1")
        # 1001 has history dual text, 1002 doesn't; 1003 is an alias of 1001 (also pool)
        new_source = make_modern_source(self.root / "m2", {
            1001: {"name": "A-x", "desc": "alpha CHANGED"}, 1002: {"name": "B-x", "desc": "be ta"}, 9999: {"name": "NEW"}})
        new = csr.import_modern(self.data, new_source, "20260102", "t")["version"]
        report = csr.diff_modern(self.data, old, new, revision)
        changes = {(c["id"], c["lang"], c["field"]): c for c in report["poolChanges"]}
        self.assertEqual(changes[(1001, "zh", "desc")]["classification"], "known-errata-post-differs-from-new-modern")
        self.assertEqual(changes[(1002, "zh", "desc")]["classification"], "uncovered")
        self.assertTrue(changes[(1002, "zh", "desc")]["formatOnly"])  # whitespace-only
        self.assertEqual(report["summary"]["languages"]["zh"]["added"], 1)
        self.assertEqual(report["added"]["zh"][0]["id"], 9999)
        run = csr.run_diff(self.data, old, new, revision)
        self.assertGreater(run["pendingTotal"], 0)
        pending_before = json.loads((self.data.reports / "pending-review.json").read_text())["items"]
        # a later, unrelated update must not drop the unresolved items
        third_source = make_modern_source(self.root / "m3", {1001: {"name": "A-x", "desc": "alpha CHANGED"}, 7777: {"name": "N"}})
        third = csr.import_modern(self.data, third_source, "20260103", "t")["version"]
        csr.run_diff(self.data, new, third, revision)
        pending_after = json.loads((self.data.reports / "pending-review.json").read_text())["items"]
        self.assertTrue(set(pending_before) <= set(pending_after))
        removed = csr.acknowledge(self.data, ["1001"], "reviewed")
        self.assertGreater(removed["acknowledged"], 0)
        self.assertTrue(all(not key.startswith("1001|") for key in json.loads((self.data.reports / "pending-review.json").read_text())["items"]))

    def test_history_files_are_not_modified_by_a_modern_update(self):
        revision = self.history()
        before = {p.name: csr.sha256_file(p) for p in (self.data.history_dir(revision) / "zh-CN").glob("*")}
        old = self.modern("m1")
        new = csr.import_modern(self.data, make_modern_source(self.root / "m2", {1001: {"name": "Z", "desc": "zzz"}}), "20260102", "t")["version"]
        csr.run_diff(self.data, old, new, revision)
        csr.switch(self.data, "modern", new)
        after = {p.name: csr.sha256_file(p) for p in (self.data.history_dir(revision) / "zh-CN").glob("*")}
        self.assertEqual(before, after)

    # ---- baseline install
    def test_pinned_index_required_and_idempotent(self):
        modern, history = self.modern("m1"), self.history()
        index = csr.ensure_search_index(self.data, modern, history)
        index.pop("reused")
        lock = {"format": 2, "index": index, "modern": csr.describe(self.data, "modern", modern),
                "history": csr.describe(self.data, "history", history)}
        versions = self.root / "versions.json"

        def save():
            versions.write_text(json.dumps({"cardSearch": lock, "cardSearchSource":
                                {"directory": "card-search", "commit": "a" * 40}}))

        save()
        checkout = self.root / "checkout"
        for row in csr.locked_files(csr.read_json(versions)):
            dest = checkout / "card-search" / row["path"]
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes((self.data.root / row["path"]).read_bytes())
        data = csr.DataDirectory(self.root / "app/plugins/card-search/data")
        source = checkout / "card-search" / index["path"]
        original = source.read_bytes()
        source.unlink()
        with self.assertRaises(csr.CardSearchError):
            csr.install_baseline(data, versions, checkout)
        self.assertFalse(data.active_path.exists())
        source.write_bytes(original)
        with sqlite3.connect(source) as db:
            db.execute("UPDATE meta SET value='wrong' WHERE key='historyRevision'")
        db.close()
        index.update(bytes=source.stat().st_size, sha256=csr.sha256_file(source))
        save()
        with self.assertRaisesRegex(csr.CardSearchError, "metadata"):
            csr.install_baseline(data, versions, checkout)
        self.assertFalse(data.active_path.exists())
        source.write_bytes(original)
        index.update(bytes=len(original), sha256=csr.sha256_file(source))
        save()
        self.assertTrue(csr.install_baseline(data, versions, checkout)["pointerCreated"])
        pointer = data.active_path.read_bytes()
        self.assertEqual(csr.install_baseline(data, versions, checkout)["installed"], [])
        self.assertEqual(csr.check_installed(self.root / "app", versions), index)
        (data.root / index["path"]).write_bytes(b"X" + original[1:])
        with self.assertRaises(csr.CardSearchError):
            csr.install_baseline(data, versions, checkout)
        self.assertEqual(data.active_path.read_bytes(), pointer)
        del lock["index"]
        save()
        with self.assertRaisesRegex(csr.CardSearchError, "locked index"):
            csr.install_baseline(data, versions, checkout)

    def test_install_baseline_verifies_locks_and_never_resets_an_existing_pointer(self):
        modern = self.modern("m1")
        revision = self.history()
        entries = {"modern": csr.describe(self.data, "modern", modern), "history": csr.describe(self.data, "history", revision)}
        checkout = self.root / "checkout"
        for entry in entries.values():
            for file in entry["files"]:
                target = checkout / "card-search" / file["path"]
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes((self.data.root / file["path"]).read_bytes())
        versions = self.root / "versions.json"
        versions.write_text(json.dumps({"cardSearchSource": {"directory": "card-search"}, "cardSearch": {"format": 1, **entries}}))
        fresh = csr.DataDirectory(self.root / "fresh")
        result = csr.install_baseline(fresh, versions, checkout)
        self.assertTrue(result["pointerCreated"])
        self.assertEqual(fresh.read_active()["modern"]["current"], modern)
        self.assertEqual(fresh.read_active()["history"]["current"], revision)
        # a hot-updated pointer survives a second install
        fresh.active_path.write_text(json.dumps({"format": 1, "modern": {"current": "modern-later", "previous": modern},
                                                   "history": {"current": revision, "previous": None}}))
        again = csr.install_baseline(fresh, versions, checkout)
        self.assertFalse(again["pointerCreated"])
        self.assertEqual(fresh.read_active()["modern"]["current"], "modern-later")
        # a tampered lock must refuse and leave nothing behind
        broken = json.loads(versions.read_text())
        broken["cardSearch"]["modern"]["files"][0]["sha256"] = "0" * 64
        versions.write_text(json.dumps(broken))
        with self.assertRaises(csr.CardSearchError):
            csr.install_baseline(csr.DataDirectory(self.root / "fresh2"), versions, checkout)
        self.assertEqual(list((self.root / "fresh2" / "modern").glob("*")), [])

    def test_prune_negative_keep_refused(self):
        modern = self.modern("m1")
        with self.assertRaises(csr.CardSearchError):
            csr.prune(self.data, -1)
        self.assertTrue(self.data.modern_dir(modern).is_dir())

    def test_baseline_existing_version_reverified_without_source_copy(self):
        modern = self.modern("m1")
        revision = self.history()
        entries = {"modern": csr.describe(self.data, "modern", modern), "history": csr.describe(self.data, "history", revision)}
        versions = self.root / "versions.json"
        versions.write_text(json.dumps({"cardSearchSource":{"directory":"card-search"}, "cardSearch":{"format":1, **entries}}))
        absent_checkout = self.root / "absent-checkout"
        installed = csr.install_baseline(self.data, versions, absent_checkout)
        self.assertEqual(installed["installed"], [])
        file = self.data.modern_dir(modern) / "cards.en.cdb"
        original = file.read_bytes()
        file.write_bytes(original + b"x")
        pointer_before = self.data.active_path.read_bytes()
        with self.assertRaises(csr.CardSearchError):
            csr.install_baseline(self.data, versions, absent_checkout)
        self.assertEqual(file.read_bytes(), original + b"x")
        self.assertEqual(self.data.active_path.read_bytes(), pointer_before)

    def test_banlist_parser_uses_the_named_section_not_the_first_one(self):
        text = "!2010.9.1\n1 3\n!2011.3.1\n2 0\n3 1\n# c\n!2011.9.1\n4 2\n"
        self.assertEqual(csr.parse_banlist(text, "2011.3.1"), {2: 0, 3: 1})
        with self.assertRaises(csr.CardSearchError):
            csr.parse_banlist(text, "2012.1.1")

    def test_switch_builds_index_and_prune_removes_stale_indexes(self):
        m1 = self.modern("m1")
        h1 = self.history("h1")
        csr.switch(self.data, "modern", m1)
        csr.switch(self.data, "history", h1)
        active1 = json.loads(self.data.active_path.read_text())
        self.assertIn("index", active1)
        idx1 = self.data.root / active1["index"]["path"]
        self.assertTrue(idx1.is_file())
        m2 = self.modern("m2", extra={1004: {"name": "Extra", "desc": "extra"}}, label="20260102")
        csr.switch(self.data, "modern", m2)
        m3 = self.modern("m3", extra={1005: {"name": "Extra3", "desc": "extra3"}}, label="20260103")
        csr.switch(self.data, "modern", m3)
        active2 = json.loads(self.data.active_path.read_text())
        self.assertEqual(active2["index"]["modern"], m3)
        self.assertEqual(active2["index"]["history"], h1)
        idx2 = self.data.root / active2["index"]["path"]
        self.assertTrue(idx2.is_file())
        csr.prune(self.data, keep=0)
        self.assertFalse(idx1.parent.exists())
        self.assertTrue(idx2.is_file())
        self.assertEqual(csr.main(["--data", str(self.data.root), "build-index", "--force"]), 0)
        self.assertTrue(idx2.is_file())


if __name__ == "__main__":
    unittest.main()

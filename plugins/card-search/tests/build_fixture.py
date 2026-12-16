#!/usr/bin/env python3
"""Build synthetic card-search fixtures through the real resource tool (used by the plugin tests).

usage: build_fixture.py <root> modern <label> <variant>
       build_fixture.py <root> history <revision> <variant>

Sources are written under <root>/src-* and imported into <root>/data with the same code
paths the maintainer uses, so the plugin is tested against the real on-disk format.
"""
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO / "ops" / "scripts"))
sys.path.insert(0, str(REPO / "ops" / "tests"))
import card_search_resources as csr  # noqa: E402
from test_card_search_resources import make_cdb  # noqa: E402

SEP = csr.SEPARATOR
NAMES = {  # id -> (zh, ja, en, ko)
    1001: ("阿尔法", "アルファ", "Alpha Beast", "알파"),
    1002: ("强欲壶", "強欲な壺", "Pot of Greed", "탐욕의 항아리"),
    1003: ("阿尔法", "アルファ", "Alpha Beast", "알파"),
    1004: ("陷阱洞", "落とし穴", "Trap Hole", "함정 구멍"),
    1005: ("黑·魔导-士", "ブラック・マジシャン", "Dark Magician", "블랙 매지션"),
    1006: ("衍生物", "トークン", "Token Card", "토큰"),
    1007: ("融合怪", "融合モンスター", "Fusion Beast", "융합 몬스터"),
    1008: ("旧名称卡", "旧名称", "Old Name Card", "옛 이름"),
    1009: ("普通卡", "普通", "Plain Card", "일반"),
    1010: ("规则同名卡", "ルール上同名", "Rule-name Card", "룰상 같은 이름"),
    1011: ("7", "7", "7", "7"),
}
POOL = {1001: dict(type=0x21, atk=1000, level=3), 1002: dict(type=0x2), 1003: dict(type=0x21, alias=1001, atk=1000, level=3),
        1004: dict(type=0x4), 1005: dict(type=0x11, atk=2500, level=7), 1006: dict(type=0x4011, atk=0, level=1),
        1007: dict(type=0x41, atk=-2, level=8), 1008: dict(type=0x2), 1009: dict(type=0x21, atk=800, level=4), 1010: dict(type=0x21, alias=1001, atk=1800, level=4), 1011: dict(type=0x2)}
LANGS = csr.LANGS


def hist_desc(code, lang):
    if code == 1001:
        return f"【1103 X】\nold-{lang}\n{SEP}\n【2016 Y】\nnew-{lang}"
    if code == 1011 and lang == "en":
        return "During the End Phase, gain 500 LP."
    if code == 1004 and lang == "en":
        return "Send this card to the Graveyard during the Standby Phase."
    return f"history text {code} {lang}"


def build_history(root, revision, variant):
    env = Path(root) / f"src-history-{revision}"
    manifest = {"environment": "1103-706", "revision": revision, "banlist": "2011.3.1", "banlistProtocolHash": "0x1",
                "cardCount": len(POOL), "locales": {}}
    env.mkdir(parents=True, exist_ok=True)
    lflist = b"!2010.9.1\n1005 0\n!2011.3.1\n1001 1\n1002 0\n1004 2\n1003 2\n1006 3\n"
    (env / "lflist.conf").write_bytes(lflist)
    manifest["banlistSha256"] = csr.sha256_bytes(lflist)
    for index, lang in enumerate(LANGS):
        rows = {}
        for code, fields in POOL.items():
            rows[code] = {"name": NAMES[code][index], "desc": hist_desc(code, lang), **fields}
            if variant == 2 and code == 1009:
                rows[code]["name"] = NAMES[code][index] + "·改"
        directory = env / csr.LOCALES[lang]
        make_cdb(directory / "cards.cdb", rows)
        (directory / "strings.conf").write_text("!system 1 x\n", encoding="utf-8")
        manifest["locales"][csr.LOCALES[lang]] = {
            "cardsSha256": csr.sha256_file(directory / "cards.cdb"), "cardsBytes": (directory / "cards.cdb").stat().st_size,
            "stringsSha256": csr.sha256_file(directory / "strings.conf")}
    (env / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    data = csr.DataDirectory(Path(root) / "data")
    csr.import_history(data, env)


def build_modern(root, label, variant):
    src = Path(root) / f"src-modern-{label}"
    for index, lang in enumerate(LANGS):
        rows = {}
        for code, fields in POOL.items():
            name = NAMES[code][index]
            desc = f"modern text {code} {lang}"
            if code == 1008:
                name = f"新名称卡-{lang}"
            if variant == 2 and code == 1009:
                desc = f"MODERN UPDATED {code} {lang}"
            rows[code] = {"name": name, "desc": desc, **fields}
        rows[2001] = {"name": f"新世代怪兽-{lang}", "desc": f"modern only {'v2 ' if variant == 2 else ''}{lang}", "type": 0x21, "atk": 1500, "level": 4}
        rows[2002] = {"name": NAMES[1005][index], "desc": "alt art of 1005", "type": 0x11, "alias": 1005, "atk": 2500, "level": 7}
        if lang == "ja":
            rows[2003] = {"name": "ジャパンのみ", "desc": "ja only", "type": 0x21, "atk": 100, "level": 1}
        rows[2004] = {"name": f"灵摆-{lang}", "desc": "pendulum", "type": 0x1000021, "atk": 1000, "def": 0, "level": (3 << 24) | (5 << 16) | 4}
        rows[2005] = {"name": f"连接-{lang}", "desc": "link", "type": 0x4000021, "atk": 2300, "def": 0x2F, "level": 2}
        if variant == 2:
            rows[2006] = {"name": f"后来的新卡-{lang}", "desc": "added later", "type": 0x21, "atk": 0, "level": 1}
        make_cdb(src / csr.LOCALES[lang] / "cards.cdb", rows)
    data = csr.DataDirectory(Path(root) / "data")
    result = csr.import_modern(data, src, label, "test fixture")
    print(result["version"])


if __name__ == "__main__":
    root, kind, name, variant = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
    (build_modern if kind == "modern" else build_history)(root, name, variant)

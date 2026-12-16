"""Generate the four static rulings snapshots from reviewed source and a local 1103 CDB.
No runtime dependency. Run offline, never on an active server. --check verifies checked-in output.
"""
import argparse
import hashlib
import json
import re
import sqlite3
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
LANGS = {"zh":"zh-CN", "ja":"ja-JP", "en":"en-US", "ko":"ko-KR"}
CATEGORIES = {"hidden", "activation", "battle", "control", "resolution"}
MAX_BYTES = 5 * 1024 * 1024

def require(ok, message):
    if not ok:
        raise ValueError(message)

def generate(source, cdb_root):
    require(source["schemaVersion"] == 1 and isinstance(source["contentRevision"], str), "invalid source schema")
    entries = source["entries"]
    require(isinstance(entries,list) and len(entries)<=10000, "invalid entries")
    seen=set()
    for e in entries:
        require(re.fullmatch(r"[a-z0-9][a-z0-9-]{0,100}",e["id"]) and e["id"] not in seen, "invalid or duplicate entry ID")
        seen.add(e["id"])
        require(e["category"] in CATEGORIES and isinstance(e["sourceVersion"],str), "invalid category/version")
        require(set(e["text"])==set(LANGS), "missing language")
        require(all(isinstance(v,list) and len(v)==2 and all(isinstance(x,str) and x.strip() for x in v) for v in e["text"].values()), "invalid translation")
        require(isinstance(e["cardIds"],list) and all(type(x) is int and 0<x<=4294967295 for x in e["cardIds"]), "invalid card ID")
        require(isinstance(e["keywords"],list) and all(isinstance(x,str) for x in e["keywords"]), "invalid keywords")
        require(isinstance(e["sources"],list) and bool(e["sources"]), "missing sources")
        for s in e["sources"]:
            url=urlparse(s["url"])
            require(url.scheme=="https" and url.hostname and not url.username and not url.password and (re.fullmatch(r"\d{4}-\d{2}-\d{2}",s["date"]) or (s.get("kind")=="reference" and s["date"]=="")), "invalid source")
    maps={}
    for lang,locale in LANGS.items():
        f=(cdb_root/locale/"cards.cdb").resolve()
        with sqlite3.connect(f.as_uri()+"?mode=ro",uri=True) as db:
            maps[lang]={r[0]:r[1:] for r in db.execute("SELECT d.id,d.alias,d.type,t.name FROM datas d JOIN texts t ON t.id=d.id")}
    # Only same-name/type artwork aliases. Do not combine rule-name-only aliases.
    def aliases(cid):
        result={cid}
        for raw in maps["zh"]:
            current=raw; seen_ids=set()
            while current not in seen_ids and current in maps["zh"]:
                if current==cid:
                    result.add(raw); break
                seen_ids.add(current)
                alias,typ,name=maps["zh"][current]
                if not alias or alias==current or alias not in maps["zh"]: break
                if not name or maps["zh"][alias][2]!=name or maps["zh"][alias][1]!=typ: break
                current=alias
        return sorted(result)
    card_ids={cid for e in entries for cid in e["cardIds"]}
    names={}
    raw_ids={}
    for cid in card_ids:
        require(all(cid in maps[l] and maps[l][cid][2] for l in LANGS), f"Missing name for {cid}")
        names[cid]={l:maps[l][cid][2] for l in LANGS}
        raw_ids[cid]=aliases(cid)
    outputs={}
    def encode(value):
        data=(json.dumps(value,ensure_ascii=False,separators=(",",":"))+"\n").encode("utf-8")
        require(len(data)<=MAX_BYTES,"snapshot exceeds limit")
        return data
    manifest={"schemaVersion":1,"contentRevision":source["contentRevision"],"referenceVersion":source["referenceVersion"],"languages":{}}
    for lang in LANGS:
        out=[]
        for e in entries:
            cards=[{"id":cid,"name":names[cid][lang],"names":names[cid],"rawIds":raw_ids[cid]} for cid in e["cardIds"]]
            title,body=e["text"][lang]
            out.append({"id":e["id"],"category":e["category"],"title":title,"body":body,"cards":cards,"sources":e["sources"],"sourceVersion":e["sourceVersion"],"keywords":e["keywords"]})
        data=encode({"schemaVersion":1,"contentRevision":source["contentRevision"],"language":lang,"referenceVersion":source["referenceVersion"],"entries":out})
        outputs[f"rulings-{lang}.json"]=data
        manifest["languages"][lang]={"bytes":len(data),"sha256":hashlib.sha256(data).hexdigest()}
    outputs["rulings-manifest.json"]=encode(manifest)
    return outputs

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cdb",type=Path,required=True,help="locked historical environment directory with four locale directories")
    parser.add_argument("--source",type=Path,default=ROOT/"rulings"/"entries.json")
    parser.add_argument("--output",type=Path,default=ROOT/"web"/"assets")
    parser.add_argument("--check",action="store_true")
    args=parser.parse_args()
    source=json.loads(args.source.read_text(encoding="utf-8-sig"))
    files=generate(source,args.cdb)
    for name,data in files.items():
        path=args.output/name
        if args.check:
            require(path.is_file() and path.read_bytes()==data,f"outdated generated file: {name}")
        else:
            tmp=path.with_name("."+path.name+".tmp")
            tmp.write_bytes(data)
            tmp.replace(path)
    print("Verified" if args.check else "Generated",len(source["entries"]),"entries",sum(map(len,files.values())),"bytes")

if __name__=="__main__":
    main()

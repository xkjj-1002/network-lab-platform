"""下载大纲用到的 14 个网络到 data/raw/，并校验 sha256。

用法：
    python scripts/fetch_networks.py           # 缺什么下什么，已有文件只校验
    python scripts/fetch_networks.py --force   # 全部重新下载

文件为 graph-tool 原生格式（.gt.zst），用 common.load() 或
gt.load_graph("data/raw/xxx.gt.zst") 直接读。全部 14 个文件合计约 2.8 MB。
"""

from __future__ import annotations

import argparse
import hashlib
import json
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data" / "raw"
MANIFEST = ROOT / "data" / "manifest.json"

BASE = "https://networks.skewed.de/net/{slug}/files/{file}.gt.zst"

# (Netzschleuder 名称, 子图, 本地文件名)
SOURCES = [
    ("wikispeedia",            "links", "wikispeedia_links.gt.zst"),
    ("london_transport",       None,    "london_transport.gt.zst"),
    ("polblogs",               None,    "polblogs.gt.zst"),
    ("crime",                  None,    "crime.gt.zst"),
    ("email_enron",            None,    "email_enron.gt.zst"),
    ("email_company",         None,    "email_company.gt.zst"),
    ("air500",                 None,    "air500.gt.zst"),
    ("celegans_metabolic",     None,    "celegans_metabolic.gt.zst"),
    ("netscience",             None,    "netscience.gt.zst"),
    ("email_eu_core_temporal", "all",   "email_eu_core_temporal_all.gt.zst"),
    ("dolphins",               None,    "dolphins.gt.zst"),
    ("football",               None,    "football.gt.zst"),
    ("highschool",             None,    "highschool.gt.zst"),
    ("power",                  None,    "power.gt.zst"),
    ("sp_hospital",            None,    "sp_hospital.gt.zst"),
]


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true", help="已有文件也重新下载")
    args = ap.parse_args()

    RAW.mkdir(parents=True, exist_ok=True)
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {}

    for slug, sub, fname in SOURCES:
        url = BASE.format(slug=slug, file=sub or slug)
        dst = RAW / fname
        old = manifest.get(fname, {})

        if dst.exists() and not args.force:
            digest = sha256(dst)
            if old.get("sha256") in (None, digest):
                manifest[fname] = {**old, "net": slug, "url": url, "bytes": dst.stat().st_size, "sha256": digest}
                print(f"[ok]   {fname:40s} 已存在，校验通过")
                continue
            print(f"[warn] {fname:40s} 校验不符，重新下载")

        tmp = dst.with_suffix(dst.suffix + ".part")
        with urllib.request.urlopen(url, timeout=300) as r, tmp.open("wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        tmp.replace(dst)

        digest = sha256(dst)
        manifest[fname] = {
            "net": slug, "sub": sub, "url": url,
            "bytes": dst.stat().st_size, "sha256": digest,
        }
        print(f"[down] {fname:40s} {dst.stat().st_size / 1e6:6.2f} MB  sha256={digest[:12]}")

    MANIFEST.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n")
    print(f"\n清单已写入 {MANIFEST.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Export the Apple Docs SQLite lexical corpus into plain-text UTF-8 `.jsonl.gz` shards.

Hermes Catalog Rule 17 (`scripts/scan_plugin_payloads.py`) allows compressed plain-text
data files (`.jsonl.gz`, <= 64 MiB uncompressed), while `plugins_install_scan.py` flags
single files > 1,024 KB. Sharding ~118k symbols into 28,000-row `.jsonl.gz` files keeps
every file under 1 MiB, keeps total shipped data at ~2.29 MiB, and keeps zero binary
SQLite files in git.

Usage:
    python3 scripts/export-corpus.py [--source hermes/data/apple-docs.db] [--out hermes/data]
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import io
import json
import sqlite3
from pathlib import Path

_DEFAULT_ROWS_PER_SHARD = 32_000
_MAX_SHARD_BYTES = 1000 * 1024  # Stay comfortably below Hermes's 1,024 KB single-file limit


def export_corpus(
    source_db: Path,
    out_dir: Path,
    *,
    rows_per_shard: int = _DEFAULT_ROWS_PER_SHARD,
) -> dict:
    if not source_db.is_file():
        raise FileNotFoundError(f"Source SQLite database not found: {source_db}")

    out_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(f"file:{source_db.resolve()}?mode=ro", uri=True)
    try:
        meta = {
            row[0]: row[1]
            for row in conn.execute("SELECT key, value FROM meta ORDER BY key").fetchall()
        }
        rows = conn.execute(
            """
            SELECT id, framework, title, kind, abstract, path, platforms, is_primary_type
            FROM symbols
            ORDER BY id ASC
            """
        ).fetchall()
    finally:
        conn.close()

    # Remove any old shards before writing fresh ones
    for old in out_dir.glob("symbols-*.jsonl.gz"):
        old.unlink()

    shards_meta: list[dict] = []
    combined_hasher = hashlib.sha256()

    for idx, start in enumerate(range(0, len(rows), rows_per_shard), 1):
        chunk = rows[start : start + rows_per_shard]
        filename = f"symbols-{idx:02d}.jsonl.gz"
        shard_path = out_dir / filename

        buf = io.BytesIO()
        raw_bytes = 0
        with gzip.GzipFile(
            filename="",
            mode="wb",
            compresslevel=9,
            fileobj=buf,
            mtime=0,
        ) as gz:
            for r in chunk:
                record = [
                    r[0],
                    r[1],
                    r[2],
                    r[3],
                    r[4] or "",
                    r[5],
                    r[6] or "[]",
                    int(r[7] or 0),
                ]
                line = (
                    json.dumps(record, separators=(",", ":"), ensure_ascii=False).encode(
                        "utf-8"
                    )
                    + b"\n"
                )
                raw_bytes += len(line)
                gz.write(line)

        compressed = buf.getvalue()
        if len(compressed) > _MAX_SHARD_BYTES:
            raise ValueError(
                f"{filename} is {len(compressed)} bytes (exceeds {_MAX_SHARD_BYTES} byte limit); "
                "lower --rows-per-shard."
            )

        shard_sha = hashlib.sha256(compressed).hexdigest()
        combined_hasher.update(f"{filename}:{shard_sha}\n".encode("ascii"))
        shard_path.write_bytes(compressed)

        shards_meta.append(
            {
                "file": filename,
                "rows": len(chunk),
                "compressedBytes": len(compressed),
                "uncompressedBytes": raw_bytes,
                "sha256": shard_sha,
            }
        )

    frameworks_raw = meta.get("frameworks", "[]")
    try:
        frameworks = json.loads(frameworks_raw)
        if not isinstance(frameworks, list):
            frameworks = []
    except ValueError:
        frameworks = []

    manifest = {
        "formatVersion": 1,
        "schema": [
            "id",
            "framework",
            "title",
            "kind",
            "abstract",
            "path",
            "platforms",
            "is_primary_type",
        ],
        "corpusSha256": combined_hasher.hexdigest(),
        "symbolCount": len(rows),
        "builtAt": meta.get("built_at") or "",
        "repairedAt": meta.get("repaired_at") or "",
        "frameworks": frameworks,
        "shards": shards_meta,
    }

    manifest_path = out_dir / "corpus.manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, indent="\t", ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        type=Path,
        default=Path("hermes/data/apple-docs.db"),
        help="Path to source SQLite database",
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("hermes/data"),
        help="Output directory for corpus.manifest.json and symbols-*.jsonl.gz",
    )
    parser.add_argument(
        "--rows-per-shard",
        type=int,
        default=_DEFAULT_ROWS_PER_SHARD,
        help="Maximum symbol rows per gzipped JSONL shard",
    )
    args = parser.parse_args()
    manifest = export_corpus(
        args.source, args.out, rows_per_shard=args.rows_per_shard
    )
    total_kb = sum(s["compressedBytes"] for s in manifest["shards"]) / 1024
    print(
        f"Exported {manifest['symbolCount']:,} symbols into {len(manifest['shards'])} shards "
        f"({total_kb:.1f} KiB total, sha256={manifest['corpusSha256'][:16]}...)"
    )
    for s in manifest["shards"]:
        print(
            f"  - {s['file']}: {s['rows']:,} rows, "
            f"{s['compressedBytes'] / 1024:.1f} KiB compressed, "
            f"{s['uncompressedBytes'] / (1024 * 1024):.2f} MiB raw"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

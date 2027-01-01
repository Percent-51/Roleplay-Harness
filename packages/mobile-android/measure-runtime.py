"""只读量取已有发行件；不打包、不安装、不裁剪。使用 Python 标准库。"""

import argparse
import json
import pathlib
import zipfile
import zlib


def category(path):
    if path.startswith("resources/app/runtime/node/"):
        return "windows-node-excluded"
    if path.startswith("resources/app/runtime/"):
        return "other-native-runtime"
    if path.startswith("resources/app/product/assets/"):
        return "web-bundle-and-notices"
    if "/node_modules/" in path:
        return "unbundled-node-modules"
    if path.startswith("resources/app/product/"):
        return "service-source-and-resources"
    if path.startswith("resources/app/"):
        return "desktop-launch-excluded"
    return "electron-shell-excluded"


def file_sizes(file):
    compressor = zlib.compressobj(level=6, wbits=-15)
    raw = compressed = 0
    with file.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            raw += len(chunk)
            compressed += len(compressor.compress(chunk))
    return raw, compressed + len(compressor.flush())


def measure_release(root):
    root = pathlib.Path(root).resolve(strict=True)
    manifest = json.loads((root / "release-02.json").read_text(encoding="utf-8"))
    expected = {row["path"]: row["size"] for row in manifest["files"]}
    rows = []
    for file in sorted(root.rglob("*")):
        if file.is_symlink():
            raise ValueError(f"发行件含符号链接，不能按普通文件计量：{file}")
        if not file.is_file():
            continue
        path = file.relative_to(root).as_posix()
        raw, compressed = file_sizes(file)
        rows.append({"path": path, "group": category(path), "bytes": raw,
                     "deflate6Bytes": compressed})
    actual = {row["path"]: row["bytes"] for row in rows}
    mismatches = [{"path": path, "manifestBytes": size, "actualBytes": actual.get(path)}
                  for path, size in expected.items() if actual.get(path) != size]
    unlisted = [path for path in actual if path not in expected]
    groups = {}
    for row in rows:
        group = groups.setdefault(row["group"], {"files": 0, "bytes": 0, "deflate6Bytes": 0})
        group["files"] += 1
        group["bytes"] += row["bytes"]
        group["deflate6Bytes"] += row["deflate6Bytes"]
    product_rows = [row for row in rows if row["path"].startswith("resources/app/product/")]
    packages = {}
    for row in product_rows:
        parts = row["path"].split("/")
        key = "/".join(parts[:5] if parts[3] == "packages" else parts[:4])
        packages[key] = packages.get(key, 0) + row["bytes"]
    return {"root": str(root), "groups": groups,
            "manifestSizeMismatches": mismatches, "filesNotInManifest": unlisted,
            "portableSettings": json.loads((root / "resources/app/portable.json").read_text(encoding="utf-8")),
            "productSubtotals": dict(sorted(packages.items(), key=lambda row: -row[1])),
            "files": rows}


def measure_node_archive(archive):
    archive = pathlib.Path(archive).resolve(strict=True)
    with zipfile.ZipFile(archive) as source:
        rows = [{"path": row.filename, "bytes": row.file_size, "zipDeflateBytes": row.compress_size}
                for row in source.infolist() if not row.is_dir()]
        libraries = [row for row in rows if row["path"].endswith("libnode.so")]
        return {"archive": str(archive), "archiveBytes": archive.stat().st_size,
                "libraries": libraries, "archiveFiles": len(rows),
                "note": "ZIP 的全部 ABI 与头文件不是单个 arm64 APK 的运行时大小。"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release-root", required=True)
    parser.add_argument("--node-mobile-archive")
    parser.add_argument("--output", required=True, help="新 JSON 文件；存在则拒绝覆盖")
    args = parser.parse_args()
    result = {"format": "android-runtime-size/v1", "compression":
              "逐文件 raw DEFLATE level 6，不含 ZIP 目录/对齐；不是 APK 实测大小。",
              "release": measure_release(args.release_root)}
    if args.node_mobile_archive:
        result["referenceNodeMobile"] = measure_node_archive(args.node_mobile_archive)
    with pathlib.Path(args.output).open("x", encoding="utf-8", newline="\n") as target:
        json.dump(result, target, ensure_ascii=False, indent=2)
        target.write("\n")
    print(json.dumps({"output": str(pathlib.Path(args.output).resolve()),
                      "groups": result["release"]["groups"],
                      "manifestSizeMismatches": result["release"]["manifestSizeMismatches"],
                      "referenceNodeMobile": result.get("referenceNodeMobile")}, ensure_ascii=False))


if __name__ == "__main__":
    main()

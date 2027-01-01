"""读取上游 ZIP 中央目录以量取 libnode.so，不下载/安装整套 Node。"""

import argparse
import json
import pathlib
import struct
import urllib.request

HEADERS = {"User-Agent": "Mozilla/5.0"}
API = "https://api.github.com/repos/nodejs-mobile/nodejs-mobile"


def read_range(url, first, last):
    request = urllib.request.Request(url, headers={**HEADERS, "Accept": "application/octet-stream",
                                                  "Range": f"bytes={first}-{last}"})
    with urllib.request.urlopen(request, timeout=40) as response:
        expected = f"bytes {first}-{last}/"
        if response.status != 206 or not response.headers.get("Content-Range", "").startswith(expected):
            raise ValueError("上游未返回所请求的 ZIP 字节范围")
        data = response.read()
        if len(data) != last - first + 1:
            raise ValueError("ZIP 字节范围未完整返回")
        return data


def central_rows(directory):
    rows, offset = [], 0
    while offset < len(directory):
        values = struct.unpack_from("<IHHHHHHIIIHHHHHII", directory, offset)
        if values[0] != 0x02014B50:
            raise ValueError("ZIP 中央目录签名不符")
        name_length, extra_length, comment_length = values[10:13]
        name = directory[offset + 46:offset + 46 + name_length].decode("utf-8")
        if not name.endswith("/"):
            rows.append({"path": name, "bytes": values[9], "zipDeflateBytes": values[8]})
        offset += 46 + name_length + extra_length + comment_length
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tag", default="v18.20.4")
    parser.add_argument("--output", required=True, help="新的 JSON 文件，不覆盖旧记录")
    args = parser.parse_args()
    release_url = f"{API}/releases/tags/{args.tag}"
    with urllib.request.urlopen(urllib.request.Request(release_url, headers=HEADERS), timeout=40) as response:
        release = json.load(response)
    asset = next(row for row in release["assets"] if row["name"].endswith("-android.zip"))
    download_url = asset["url"] + "?download=1"
    size = asset["size"]
    first = max(0, size - 65557)
    tail = read_range(download_url, first, size - 1)
    eocd = tail.rfind(b"PK\x05\x06")
    if eocd < 0:
        raise ValueError("ZIP 结束目录记录缺失")
    _, disk, directory_disk, disk_entries, entries, length, offset, _ = struct.unpack_from("<IHHHHIIH", tail, eocd)
    if disk or directory_disk or disk_entries != entries or entries == 65535 or length == 0xFFFFFFFF:
        raise ValueError("本脚本仅处理该发行包的单卷非 ZIP64 目录")
    directory = tail[offset - first:offset - first + length] if offset >= first else read_range(download_url, offset, offset + length - 1)
    rows = central_rows(directory)
    report = {"format": "node-mobile-release-size/v1", "release": args.tag,
              "publishedAt": release["published_at"], "source": release_url,
              "assetUrl": asset["browser_download_url"], "archiveBytes": size,
              "archiveEntries": entries, "archiveFiles": len(rows),
              "libraries": [row for row in rows if row["path"].endswith("libnode.so")],
              "licenseEntries": [row for row in rows if any(part in row["path"].lower()
                                  for part in ["license", "notice", "copying"])],
              "method": "上游 ZIP 中央目录实测；未安装或运行其原生库。"}
    with pathlib.Path(args.output).open("x", encoding="utf-8", newline="\n") as target:
        json.dump(report, target, ensure_ascii=False, indent=2)
        target.write("\n")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()

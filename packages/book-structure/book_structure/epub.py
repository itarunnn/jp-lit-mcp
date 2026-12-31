"""生成したEPUBの構成ファイルだけを格納する。"""
import hashlib
import json
from pathlib import Path
import re
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


def pack_epub(source: Path, output: Path):
    files = json.loads(source.read_text(encoding="utf-8"))
    with ZipFile(output, "x", compression=ZIP_DEFLATED) as archive:
        archive.writestr("mimetype", "application/epub+zip", compress_type=ZIP_STORED)
        for item in files:
            name = item["path"]
            if not re.fullmatch(r"(?:META-INF/container\.xml|EPUB/(?:package\.opf|book\.css|(?:book|nav|source-\d+)\.xhtml|image-\d+\.(?:jpg|png)))", name):
                raise ValueError("EPUBのファイル名が不正です")
            file = source.parent / name
            if not file.resolve().is_relative_to(source.parent.resolve()):
                raise ValueError("EPUBの作業フォルダ外です")
            data = file.read_bytes()
            if hashlib.sha256(data).hexdigest() != item["sha256"]:
                raise ValueError("EPUBの構成ファイルが変更されました")
            archive.writestr(name, data)

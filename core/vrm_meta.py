"""Сведения о VRM прямо из файла: название, автор, лицензия, превью. Без сторонних библиотек."""
import json
import struct
from functools import lru_cache
from pathlib import Path
from urllib.parse import quote

LICENSE_RU = {
    "everyone": "аватар — всем", "onlyAuthor": "аватар — только автору", "author": "аватар — только автору",
    "onlySeparatelyLicensedPerson": "аватар — по отдельной лицензии", "explicitlyLicensedPerson": "аватар — по договорённости",
    "Everyone": "аватар — всем", "OnlyAuthor": "аватар — только автору", "ExplicitlyLicensedPerson": "аватар — по договорённости",
}


def revision(path):
    stat = Path(path).stat()
    return f"{stat.st_ino:x}-{stat.st_mtime_ns:x}-{stat.st_size:x}"


def _header(stream):
    header = stream.read(20)
    if len(header) != 20:
        raise ValueError("неполный заголовок GLB")
    magic, version, total, length, kind = struct.unpack("<4sIII4s", header)
    if magic != b"glTF" or version != 2 or kind != b"JSON" or length > total - 20:
        raise ValueError("не GLB 2")
    stream.seek(0, 2)
    if stream.tell() < total:
        raise ValueError("файл загружен не полностью")
    stream.seek(20)
    return json.loads(stream.read(length))


def read_header(path):
    """Only material and node metadata is needed by clothing inspection."""
    with Path(path).open("rb") as stream:
        return _header(stream)


def validate(path):
    js = read_header(path)
    ext = js.get("extensions", {})
    vrm = ext.get("VRMC_vrm") or ext.get("VRM")
    if not isinstance(vrm, dict) or not vrm.get("humanoid") or not js.get("meshes"):
        raise ValueError("файл не содержит модели VRM")


def _preview(stream, js, m):
    # VRM 1 names an image. VRM 0 names a texture, including texture zero.
    i = m.get("thumbnailImage")
    if i is None and m.get("texture") is not None:
        if m["texture"] < 0:
            return None
        i = js["textures"][m["texture"]]["source"]
    if i is None or i < 0:
        return None
    img = js["images"][i]
    view = js["bufferViews"][img["bufferView"]]
    chunk = stream.read(8)
    if len(chunk) != 8 or view.get("buffer", 0) != 0:
        return None
    size, tag = struct.unpack("<I4s", chunk)
    offset, length = view.get("byteOffset", 0), view["byteLength"]
    if tag != b"BIN\0" or offset < 0 or not 0 < length <= 16 * 1024**2 or offset + length > size:
        return None
    stream.seek(offset, 1)
    data = stream.read(length)
    if len(data) != length:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", data
    if data.startswith(b"\xff\xd8"):
        return ".jpg", data
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp", data
    return None


def read(path, thumbs_dir):
    # Callers add per-user settings and the current flag. Never share that mutable dict.
    path = Path(path)
    return _metadata(path, Path(thumbs_dir), revision(path)).copy()


@lru_cache(maxsize=256)
def _metadata(path, thumbs_dir, rev):
    with path.open("rb") as stream:
        js = _header(stream)
        ext = js.get("extensions", {})
        v1 = (ext.get("VRMC_vrm") or {}).get("meta")
        v0 = (ext.get("VRM") or {}).get("meta")
        m = v1 or v0 or {}
        try:
            preview = _preview(stream, js, m)
        except (IndexError, KeyError, TypeError, ValueError, OSError):
            preview = None
    info = {"name": path.name, "spec": "1.0" if v1 else "0.x", "revision": rev,
            "title": m.get("name") or m.get("title") or path.stem,
            "author": ", ".join(m.get("authors") or []) or m.get("author") or "",
            "credit": (m.get("creditNotation") == "required") if v1 else None,
            "avatar": LICENSE_RU.get(m.get("avatarPermission") or m.get("allowedUserName") or "", ""),
            "license": m.get("licenseUrl") or m.get("licenseName") or m.get("otherLicenseUrl") or "",
            "commercial": m.get("commercialUsage") or m.get("commercialUssageName") or "",
            "size_mb": round(path.stat().st_size / 2**20, 1), "thumb": None}
    if preview:
        suffix, data = preview
        try:
            thumbs_dir.mkdir(exist_ok=True)
            out = thumbs_dir / (path.stem + suffix)
            if revision(path) != rev:
                return info
            if not out.exists() or out.read_bytes() != data:
                out.write_bytes(data)
            info["thumb"] = f"/models/.thumbs/{quote(out.name)}?v={rev}"
        except OSError:
            pass
    return info

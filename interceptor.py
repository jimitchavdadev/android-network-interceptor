"""mitmproxy addon that captures outgoing Android HTTP/HTTPS requests and raw protobuf trees."""

from __future__ import annotations

import base64
import gzip
import json
import re
import struct
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from mitmproxy import http

LOG_PATH = Path(__file__).resolve().parent / "captured_requests.jsonl"

INTERESTING_HOSTS = (
    "app-measurement.com",
    "firebaseinstallations.googleapis.com",
    "firebaselogging-pa.googleapis.com",
    "firebase.googleapis.com",
    "google-analytics.com",
    "googleapis.com",
)


def extract_printable_tokens(raw: bytes) -> list[str]:
    """Extract readable ASCII strings from binary/protobuf payloads for inspection."""
    if raw[:2] == b"\x1f\x8b":
        try:
            raw = gzip.decompress(raw)
        except OSError:
            pass
    matches = re.findall(rb"[ -~]{4,}", raw)
    return [m.decode("ascii", errors="replace") for m in matches[:120]]


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    shift = 0
    val = 0
    while True:
        if pos >= len(buf):
            raise ValueError("Truncated varint")
        b = buf[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, pos
        shift += 7
        if shift > 64:
            raise ValueError("Varint too long")


def decode_protobuf_wire(buf: bytes, depth: int = 0) -> list[dict[str, Any]] | None:
    """Decode raw protobuf wire format without .proto schema (protoc --decode_raw equivalent)."""
    if not buf or depth > 10:
        return None
    fields: list[dict[str, Any]] = []
    pos = 0
    try:
        while pos < len(buf):
            tag, pos = _read_varint(buf, pos)
            field_no = tag >> 3
            wire_type = tag & 0x07
            if field_no == 0:
                return None
            if wire_type == 0:  # varint
                val, pos = _read_varint(buf, pos)
                fields.append({"field": field_no, "wire": "varint", "value": val})
            elif wire_type == 1:  # fixed64 / double
                if pos + 8 > len(buf):
                    return None
                chunk = buf[pos : pos + 8]
                pos += 8
                u64 = struct.unpack("<Q", chunk)[0]
                f64 = struct.unpack("<d", chunk)[0]
                fields.append({"field": field_no, "wire": "fixed64", "uint64": u64, "double": f64})
            elif wire_type == 2:  # length-delimited
                length, pos = _read_varint(buf, pos)
                if pos + length > len(buf):
                    return None
                chunk = buf[pos : pos + length]
                pos += length
                nested = decode_protobuf_wire(chunk, depth + 1)
                if nested is not None and len(nested) > 0:
                    fields.append({"field": field_no, "wire": "message", "value": nested})
                else:
                    try:
                        text = chunk.decode("utf-8")
                        if all(ch == "\n" or ch == "\t" or 32 <= ord(ch) <= 126 for ch in text):
                            fields.append({"field": field_no, "wire": "string", "value": text})
                        else:
                            fields.append({"field": field_no, "wire": "bytes_hex", "value": chunk.hex()})
                    except UnicodeDecodeError:
                        fields.append({"field": field_no, "wire": "bytes_hex", "value": chunk.hex()})
            elif wire_type == 5:  # fixed32 / float
                if pos + 4 > len(buf):
                    return None
                chunk = buf[pos : pos + 4]
                pos += 4
                u32 = struct.unpack("<I", chunk)[0]
                f32 = struct.unpack("<f", chunk)[0]
                fields.append({"field": field_no, "wire": "fixed32", "uint32": u32, "float": f32})
            else:
                return None
        return fields
    except (ValueError, struct.error):
        return None


class RequestInterceptor:
    def __init__(self) -> None:
        LOG_PATH.write_text("", encoding="utf-8")

    def response(self, flow: http.HTTPFlow) -> None:
        req = flow.request
        resp = flow.response
        host = req.pretty_host
        is_firebase = any(domain in host for domain in INTERESTING_HOSTS)

        raw_body = req.raw_content or b""
        if req.headers.get("content-encoding", "").lower() == "gzip" and raw_body:
            try:
                decompressed = gzip.decompress(raw_body)
            except OSError:
                decompressed = raw_body
        else:
            decompressed = raw_body

        proto_tree = decode_protobuf_wire(decompressed) if ("app-measurement.com" in host and decompressed) else None

        entry = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "http_version": req.http_version,
            "method": req.method,
            "url": req.pretty_url,
            "host": host,
            "path": req.path,
            "status_code": resp.status_code if resp else None,
            "request_headers": dict(req.headers),
            "content_length": len(raw_body),
            "decompressed_length": len(decompressed),
            "raw_body_b64": base64.b64encode(raw_body).decode("ascii") if raw_body else "",
            "decompressed_body_b64": base64.b64encode(decompressed).decode("ascii") if decompressed else "",
            "protobuf_wire": proto_tree,
            "printable_tokens": extract_printable_tokens(decompressed) if decompressed else [],
            "is_firebase_related": is_firebase,
        }

        with LOG_PATH.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry) + "\n")

        tag = "[FIREBASE]" if is_firebase else "[HTTP]"
        print(
            f"{tag} {req.method} {req.pretty_url} -> {entry['status_code']} "
            f"(req={len(raw_body)}B, decoded={len(decompressed)}B)",
            flush=True,
        )


addons = [RequestInterceptor()]

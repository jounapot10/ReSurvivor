#!/usr/bin/env python3
"""Local PSX server with streaming uploads, Range requests, BIOS/game inspection and TV LAN support."""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import unquote
import argparse
import hashlib
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import zlib
from datetime import datetime, timezone
try:
    import psycopg2
except ImportError:
    psycopg2 = None

ROOT = Path(__file__).resolve().parent
GAMES = ROOT / "games"
BIOS_DIR = ROOT / "bios"

ALLOWED_UPLOAD = {".cue", ".bin", ".chd", ".pbp", ".iso", ".img", ".m3u", ".7z", ".zip"}
LAUNCHABLE = {".cue", ".chd", ".pbp", ".iso", ".img", ".m3u", ".bin"}
COVER_EXTS = (".webp", ".jpg", ".jpeg", ".png")
DISCONNECTED_ERRORS = (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError)
CHUNK_SIZE = 1024 * 1024  # 1 MB
MAX_UPLOAD_BYTES = 2 * 1024 * 1024 * 1024  # 2 GB

CONVERT_LOCK = threading.Lock()
CONVERT_STATE = {
    "running": False,
    "current": "",
    "converted": [],
    "errors": [],
    "message": "",
}
STATS_LOCK = threading.Lock()
GAME_STATS_FILE = ROOT / "game_stats.json"
DATABASE_URL = os.environ.get("DATABASE_URL", "")


def find_chdman():
    for candidate in (ROOT / "chdman.exe", ROOT / "chdman"):
        if candidate.is_file():
            return str(candidate)
    return shutil.which("chdman")


def load_game_stats():
    try:
        with GAME_STATS_FILE.open("r", encoding="utf-8") as handle:
            parsed = json.load(handle)
        return parsed if isinstance(parsed, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_game_stats(stats):
    tmp = GAME_STATS_FILE.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as handle:
        json.dump(stats, handle, ensure_ascii=False, sort_keys=True)
    os.replace(tmp, GAME_STATS_FILE)


def postgres_stats():
    if not DATABASE_URL or psycopg2 is None:
        return None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        with conn:
            with conn.cursor() as cur:
                cur.execute("""
                    CREATE TABLE IF NOT EXISTS game_stats (
                        game_file TEXT PRIMARY KEY,
                        play_count BIGINT NOT NULL DEFAULT 0
                    )
                """)
        return conn
    except Exception as exc:
        print(f"[STATS] PostgreSQL unavailable: {exc}", flush=True)
        return None


def get_game_stats():
    conn = postgres_stats()
    if conn is not None:
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT game_file, play_count FROM game_stats")
                    return {row[0]: int(row[1]) for row in cur.fetchall()}
        finally:
            conn.close()
    with STATS_LOCK:
        return load_game_stats()


def increment_game_stat(game_file):
    conn = postgres_stats()
    if conn is not None:
        try:
            with conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        INSERT INTO game_stats (game_file, play_count)
                        VALUES (%s, 1)
                        ON CONFLICT (game_file)
                        DO UPDATE SET play_count = game_stats.play_count + 1
                    """, (game_file,))
                    cur.execute("SELECT play_count FROM game_stats WHERE game_file = %s", (game_file,))
                    return int(cur.fetchone()[0])
        finally:
            conn.close()
    with STATS_LOCK:
        stats = load_game_stats()
        stats[game_file] = int(stats.get(game_file, 0)) + 1
        save_game_stats(stats)
        return stats[game_file]


def get_unconverted_cues():
    if not GAMES.exists():
        return []
    entries = [p for p in sorted(GAMES.iterdir(), key=lambda x: x.name.casefold()) if p.is_file()]
    chd_stems = {p.stem.lower() for p in entries if p.suffix.lower() == ".chd"}
    return [p for p in entries if p.suffix.lower() == ".cue" and p.stem.lower() not in chd_stems]


def get_redundant_backups():
    """Find .cue/.bin files that already have a verified non-empty .chd counterpart."""
    if not GAMES.exists():
        return []
    entries = [p for p in sorted(GAMES.iterdir(), key=lambda x: x.name.casefold()) if p.is_file()]
    # Build mapping from lowercase stem to list of files (handle duplicate stems)
    files_by_stem = {}
    for p in entries:
        stem_low = p.stem.lower()
        if stem_low not in files_by_stem:
            files_by_stem[stem_low] = []
        files_by_stem[stem_low].append(p)
    
    chd_stems = {p.stem.lower() for p in entries if p.suffix.lower() == ".chd" and p.stat().st_size > 1024 * 1024}
    redundant = []
    seen_stems = set()
    
    for stem_low, stem_files in files_by_stem.items():
        if stem_low not in chd_stems:
            continue
        # Only process each stem once
        if stem_low in seen_stems:
            continue
        seen_stems.add(stem_low)
        
        # Find the .chd file for this stem
        chd_file = None
        for p in entries:
            if p.suffix.lower() == ".chd" and p.stem.lower() == stem_low and p.stat().st_size > 1024 * 1024:
                chd_file = p
                break
        
        if chd_file is None:
            continue
        
        # Mark all .cue and .bin files with this stem as redundant
        for p in stem_files:
            if p.suffix.lower() in {".cue", ".bin"}:
                redundant.append(p)
    
    return sorted(redundant, key=lambda x: x.name.casefold())


def _run_convert_worker(chdman_bin, cues):
    converted = []
    errors = []
    try:
        for cue in cues:
            out_path = GAMES / (cue.stem + ".chd")
            with CONVERT_LOCK:
                CONVERT_STATE["current"] = cue.name
                CONVERT_STATE["message"] = f"Převádím {cue.name} → {out_path.name}…"
            try:
                proc = subprocess.run(
                    [chdman_bin, "createcd", "-i", str(cue), "-o", str(out_path)],
                    capture_output=True,
                    text=True,
                    timeout=1800,
                )
                if proc.returncode == 0 and out_path.is_file() and out_path.stat().st_size > 0:
                    converted.append(out_path.name)
                else:
                    if out_path.is_file():
                        out_path.unlink(missing_ok=True)
                    errors.append(f"{cue.name}: selhal převod (kód {proc.returncode})")
            except Exception as exc:
                if out_path.is_file():
                    out_path.unlink(missing_ok=True)
                errors.append(f"{cue.name}: {exc}")
        with CONVERT_LOCK:
            CONVERT_STATE["converted"] = converted
            CONVERT_STATE["errors"] = errors
            CONVERT_STATE["current"] = ""
            CONVERT_STATE["running"] = False
            if converted and not errors:
                CONVERT_STATE["message"] = f"Hotovo! Převedeno {len(converted)} her do .CHD."
            elif converted and errors:
                CONVERT_STATE["message"] = f"Převedeno {len(converted)}, chyby: {len(errors)}."
            else:
                CONVERT_STATE["message"] = "Převod selhal: " + "; ".join(errors)
    except Exception as exc:
        with CONVERT_LOCK:
            CONVERT_STATE["running"] = False
            CONVERT_STATE["current"] = ""
            CONVERT_STATE["errors"] = [str(exc)]
            CONVERT_STATE["message"] = f"Chyba převodu: {exc}"

KNOWN_BIOS = {
    "924e392ed05558ffdb115408c263dccf": {"name": "SCPH1001", "region": "USA"},
    "490f666e1afb15b7362b406ed1cea246": {"name": "SCPH5501", "region": "USA"},
    "32736f17079d0b2b7024407c39bd3050": {"name": "SCPH5502", "region": "Europe"},
    "8dd7d5296a650fac7319bce665a6a53c": {"name": "SCPH5500", "region": "Japan"},
    "c53ca5908936d412331790f4426c6c33": {"name": "PSXONPSP660", "region": "Multi"},
    "dc2b9bf8da62ec93e868cfd29f0d067d": {"name": "SCPH7502", "region": "Europe"},
    "1e68c231d0896b7eadcad1d7d8e76129": {"name": "SCPH7001", "region": "USA"},
}

CUE_FILE_RE = re.compile(r'^\s*FILE\s+(?:"([^"]+)"|([^\s]+))', re.IGNORECASE | re.MULTILINE)
CUE_TRACK_RE = re.compile(r'^\s*TRACK\s+\d+', re.IGNORECASE | re.MULTILINE)
RANGE_RE = re.compile(r'^bytes=(\d*)-(\d*)$')


def detect_lan_ips():
    ips = []
    # Preferred outbound interface IP (no packet is actually sent).
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        primary = sock.getsockname()[0]
        sock.close()
        if primary and not primary.startswith("127.") and not primary.startswith("169.254."):
            ips.append(primary)
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and ip not in ips and not ip.startswith("127.") and not ip.startswith("169.254."):
                ips.append(ip)
    except OSError:
        pass
    return ips


def detect_region(name):
    low = name.lower()
    # Check for USA tags first - must not also match Europe tags
    if any(tag in low for tag in ("(usa)", "(us)", "(ntsc-u)")):
        return "USA"
    # Check for Europe tags - be careful with (pal) which can appear in various contexts
    if any(tag in low for tag in ("(europe)", "europe", "(uk)", "(de)", "(fr)", "(cz)")):
        return "Europe"
    # Check for Japan tags
    if any(tag in low for tag in ("(japan)", "(jp)", "(ntsc-j)")):
        return "Japan"
    return "Unknown"


def stable_game_id(filename):
    # Positive deterministic ID in range [100, 2_000_000_000] for EmulatorJS save isolation.
    return (zlib.crc32(filename.encode("utf-8")) & 0x7FFFFFFF) % 1999999900 + 100


def sanitize_filename(filename):
    name = Path(filename.replace("\\", "/")).name
    if name in {"", ".", ".."}:
        return ""
    suffix = Path(name).suffix.lower()
    if suffix not in ALLOWED_UPLOAD:
        return ""
    # Remove potentially dangerous characters including brackets
    name = re.sub(r"[^A-Za-z0-9._ ()\-]", "_", name)
    # Also remove brackets that could be used for path traversal
    name = name.replace("[", "").replace("]", "")
    return name


def parse_cue_info(cue_path, files_by_lower):
    try:
        text = cue_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return [], 0, ["Nelze přečíst CUE"]
    raw_refs = [(m.group(1) or m.group(2)).replace("\\", "/").split("/")[-1] for m in CUE_FILE_RE.finditer(text)]
    track_count = len(CUE_TRACK_RE.findall(text))
    resolved = []
    missing = []
    for ref in raw_refs:
        actual = files_by_lower.get(ref.lower())
        if actual:
            resolved.append(actual)
        else:
            missing.append(ref)
    return resolved, track_count, missing


def list_bios():
    BIOS_DIR.mkdir(exist_ok=True)
    result = []
    for p in sorted(BIOS_DIR.iterdir(), key=lambda x: x.name.casefold()):
        if not (p.is_file() and p.suffix.lower() in {".bin", ".rom"}):
            continue
        try:
            data = p.read_bytes()
        except OSError:
            continue
        digest = hashlib.md5(data).hexdigest()
        match = KNOWN_BIOS.get(digest)
        result.append({
            "file": p.name,
            "path": f"bios/{p.name}",
            "size": len(data),
            "md5": digest,
            "recognized": bool(match),
            "bios": match["name"] if match else "Neznámý BIOS",
            "region": match["region"] if match else "Neznámý region",
        })
    return result


def list_games():
    GAMES.mkdir(exist_ok=True)
    entries = [p for p in sorted(GAMES.iterdir(), key=lambda x: x.name.casefold()) if p.is_file()]
    files_by_lower = {p.name.lower(): p for p in entries}

    # Hide BIN files already referenced by a CUE sheet, and prefer CHD/PBP over CUE/BIN with the same stem.
    hidden_bins = set()
    compressed_stems = {p.stem.lower() for p in entries if p.suffix.lower() in {".chd", ".pbp"}}
    cue_meta = {}
    for p in entries:
        if p.suffix.lower() == ".cue":
            resolved, track_count, missing = parse_cue_info(p, files_by_lower)
            cue_meta[p.name] = (resolved, track_count, missing)
            for track_path in resolved:
                hidden_bins.add(track_path.name.lower())

    games = []
    for p in entries:
        ext = p.suffix.lower()
        if ext not in LAUNCHABLE:
            continue
        if ext == ".bin" and p.name.lower() in hidden_bins:
            continue
        if ext in {".cue", ".bin"} and p.stem.lower() in compressed_stems:
            continue

        size = 0
        try:
            size = p.stat().st_size
        except OSError:
            pass

        track_count = 1
        missing_tracks = []
        direct_bin = None
        if ext == ".cue":
            resolved, track_count, missing_tracks = cue_meta.get(p.name, ([], 0, []))
            total = 0
            for tp in resolved:
                try:
                    total += tp.stat().st_size
                except OSError:
                    pass
            if total > 0:
                size = total
            if len(resolved) == 1 and track_count == 1 and not missing_tracks:
                direct_bin = resolved[0].name

        display_name = p.stem.replace("_", " ").replace("-", " ")
        display_name = re.sub(r"\s+", " ", display_name).strip()
        is_compressed = ext in {".chd", ".pbp"}
        tv_warning = ""
        if missing_tracks:
            tv_warning = "Chybí soubor: " + ", ".join(missing_tracks)
        elif not is_compressed and size > 300 * 1024 * 1024:
            tv_warning = "Velký nekomprimovaný obraz – na TV může dojít paměť (doporučeno převést do .CHD)"
        elif not is_compressed and size > 180 * 1024 * 1024:
            tv_warning = "Pro plynulejší chod na TV doporučeno převést do .CHD"

        cover_file = ""
        stem_low = p.stem.lower()
        for cext in COVER_EXTS:
            match_cover = files_by_lower.get(stem_low + cext)
            if match_cover:
                cover_file = match_cover.name
                break

        games.append({
            "id": stable_game_id(stem_low),
            "file": p.name,
            "name": display_name,
            "type": ext[1:],
            "size": size,
            "region": detect_region(p.name),
            "trackCount": track_count,
            "missingTracks": missing_tracks,
            "directBin": direct_bin,
            "compressed": is_compressed,
            "tvWarning": tv_warning,
            "cover": cover_file,
        })
    return games


def parse_boundary(content_type):
    m = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type, re.IGNORECASE)
    if not m:
        return None
    return (m.group(1) or m.group(2)).encode("latin-1")


def stream_multipart_to_games(rfile, content_length, boundary):
    """Stream multipart/form-data file parts directly to disk without buffering the whole upload in RAM."""
    GAMES.mkdir(exist_ok=True)
    delim = b"--" + boundary
    saved = []
    remaining = content_length

    def read_chunk(size=CHUNK_SIZE):
        nonlocal remaining
        if remaining <= 0:
            return b""
        to_read = min(size, remaining)
        data = rfile.read(to_read)
        remaining -= len(data)
        return data

    buf = b""
    # Advance to first boundary
    while True:
        idx = buf.find(delim)
        if idx != -1:
            buf = buf[idx + len(delim):]
            break
        chunk = read_chunk()
        if not chunk:
            return saved
        buf += chunk
        if len(buf) > 2 * CHUNK_SIZE:
            buf = buf[-len(delim) - 4:]

    # State machine for parsing multipart parts
    while True:
        # Ensure we have at least enough bytes
        while len(buf) < 2:
            chunk = read_chunk()
            if not chunk:
                return saved
            buf += chunk

        # Check for end of stream (final boundary--)
        if buf.startswith(b"--"):
            # If we have content pending, try to process it first
            if buf[2:4] == b"\r\n" or buf[2:3] == b"\n":
                # This is the final boundary followed by CRLF or LF, so stream is ending
                # Process any remaining data in buf before returning
                if buf[2:]:
                    # Try to process remaining as a part
                    pass
            return saved
        if buf.startswith(b"\r\n"):
            buf = buf[2:]
        elif buf.startswith(b"\n"):
            buf = buf[1:]

        # Read part headers
        while True:
            hdr_end = buf.find(b"\r\n\r\n")
            sep_len = 4
            if hdr_end == -1:
                hdr_end = buf.find(b"\n\n")
                sep_len = 2
            if hdr_end != -1:
                header_bytes = buf[:hdr_end]
                buf = buf[hdr_end + sep_len:]
                break
            chunk = read_chunk()
            if not chunk:
                return saved
            buf += chunk
            if len(buf) > 65536:
                return saved

        headers_text = header_bytes.decode("utf-8", errors="replace")
        fn_match = re.search(r'filename\*=UTF-8\'\'([^\r\n;]+)', headers_text, re.IGNORECASE)
        if fn_match:
            raw_filename = unquote(fn_match.group(1).strip())
        else:
            fn_match = re.search(r'filename="([^"]*)"', headers_text, re.IGNORECASE)
            raw_filename = fn_match.group(1) if fn_match else ""

        safe_name = sanitize_filename(raw_filename) if raw_filename else ""
        tmp_file = None
        target = None
        if safe_name:
            target = GAMES / safe_name
            if target.resolve().parent != GAMES.resolve():
                target = None
            else:
                fd, tmp_path = tempfile.mkstemp(prefix=".upload_", dir=str(GAMES))
                tmp_file = (os.fdopen(fd, "wb"), Path(tmp_path))

        marker = b"\r\n" + delim
        alt_marker = b"\n" + delim
        try:
            while True:
                idx = buf.find(marker)
                marker_offset = 2
                if idx == -1:
                    idx = buf.find(alt_marker)
                    marker_offset = 1
                if idx != -1:
                    if tmp_file:
                        tmp_file[0].write(buf[:idx])
                    buf = buf[idx + marker_offset + len(delim):]
                    break

                # Keep enough tail bytes so a boundary split across chunks is still detected.
                keep = len(marker) + 4
                if len(buf) > keep:
                    if tmp_file:
                        tmp_file[0].write(buf[:-keep])
                    buf = buf[-keep:]

                chunk = read_chunk()
                if not chunk:
                    if tmp_file and buf:
                        tmp_file[0].write(buf)
                    buf = b""
                    break
                buf += chunk

            if tmp_file and target:
                tmp_file[0].close()
                tmp_file = None
                os.replace(tmp_path, target)
                saved.append(safe_name)
        finally:
            if tmp_file:
                try:
                    tmp_file[0].close()
                except OSError:
                    pass
                try:
                    tmp_file[1].unlink(missing_ok=True)
                except OSError:
                    pass


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


class Handler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".wasm": "application/wasm",
        ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".svg": "image/svg+xml",
        ".webp": "image/webp",
        ".ico": "image/x-icon",
        ".bin": "application/octet-stream",
        ".iso": "application/octet-stream",
        ".img": "application/octet-stream",
        ".pbp": "application/octet-stream",
        ".chd": "application/octet-stream",
        ".cue": "text/plain; charset=utf-8",
        ".m3u": "text/plain; charset=utf-8",
    }

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _add_security_and_thread_headers(self):
        if getattr(self.server, "enable_threads", False):
            self.send_header("Cross-Origin-Opener-Policy", "same-origin")
            self.send_header("Cross-Origin-Embedder-Policy", "require-corp")

    def log_message(self, format, *args):
        if self.command == "GET" and self.path.split("?", 1)[0] == "/":
            forwarded = self.headers.get("X-Forwarded-For", "")
            ip = forwarded.split(",", 1)[0].strip() if forwarded else self.client_address[0]
            try:
                address = ipaddress.ip_address(ip)
                if address.is_loopback:
                    source = "localhost"
                elif address.is_private:
                    source = "lan"
                else:
                    source = "public"
            except ValueError:
                source = "unknown"
            ua = self.headers.get("User-Agent", "")
            now = datetime.now(timezone.utc).isoformat()
            print(f"[VISITOR] {now} ip={ip} source={source} ua={ua}", flush=True)
        super().log_message(format, *args)

    def send_json(self, payload, code=200):
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        try:
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self._add_security_and_thread_headers()
            self.end_headers()
            self.wfile.write(raw)
        except DISCONNECTED_ERRORS:
            pass

    def _serve_static_with_range(self, head_only=False):
        endpoint = unquote(self.path.split("?", 1)[0])
        if endpoint.lower() in {"/server.py", "/convert_to_chd.bat", "/start.bat", "/start.sh"}:
            return self.send_json({"error": "Přístup odepřen."}, 403)

        file_path = Path(self.translate_path(self.path))
        if file_path.is_dir():
            index_file = file_path / "index.html"
            if index_file.is_file():
                file_path = index_file
            else:
                return super().do_GET() if not head_only else super().do_HEAD()

        if not file_path.is_file():
            self.send_error(404, "File not found")
            return

        # Keep path inside ROOT
        try:
            file_path.resolve().relative_to(ROOT.resolve())
        except ValueError:
            self.send_error(403, "Forbidden")
            return

        try:
            st = file_path.stat()
        except OSError:
            self.send_error(404, "File not found")
            return

        total_size = st.st_size
        etag = f'"{st.st_mtime_ns:x}-{total_size:x}"'
        last_mod = self.date_time_string(st.st_mtime)
        rel = file_path.resolve().relative_to(ROOT.resolve()).as_posix().lower()
        is_media_asset = rel.startswith("games/") or rel.startswith("bios/")
        cache_ctrl = "public, max-age=86400" if is_media_asset else "no-cache"

        inm = self.headers.get("If-None-Match")
        if inm and inm.strip() == etag:
            try:
                self.send_response(304)
                self.send_header("ETag", etag)
                self.send_header("Last-Modified", last_mod)
                self.send_header("Cache-Control", cache_ctrl)
                self._add_security_and_thread_headers()
                self.end_headers()
            except DISCONNECTED_ERRORS:
                pass
            return

        start = 0
        end = total_size - 1
        status_code = 200
        range_header = self.headers.get("Range")
        if range_header and total_size > 0:
            m = RANGE_RE.match(range_header.strip())
            if m:
                start_s, end_s = m.groups()
                if start_s == "" and end_s != "":
                    suffix_len = int(end_s)
                    start = max(0, total_size - suffix_len)
                    end = total_size - 1
                else:
                    if start_s != "":
                        start = int(start_s)
                    if end_s != "":
                        end = min(int(end_s), total_size - 1)
                if start >= total_size or start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{total_size}")
                    self.end_headers()
                    return
                status_code = 206

        length = 0 if total_size == 0 else (end - start + 1)
        ctype = self.guess_type(str(file_path))

        try:
            self.send_response(status_code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(length))
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("ETag", etag)
            self.send_header("Last-Modified", last_mod)
            self.send_header("Cache-Control", cache_ctrl)
            if status_code == 206:
                self.send_header("Content-Range", f"bytes {start}-{end}/{total_size}")
            self._add_security_and_thread_headers()
            self.end_headers()

            if head_only or length == 0:
                return

            with file_path.open("rb") as f:
                if start:
                    f.seek(start)
                left = length
                while left > 0:
                    data = f.read(min(CHUNK_SIZE, left))
                    if not data:
                        break
                    self.wfile.write(data)
                    left -= len(data)
        except DISCONNECTED_ERRORS:
            pass

    def do_HEAD(self):
        endpoint = self.path.split("?", 1)[0]
        if endpoint in {"/api/system", "/api/games"}:
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            return
        return self._serve_static_with_range(head_only=True)

    def do_GET(self):
        endpoint = self.path.split("?", 1)[0]
        if endpoint == "/api/system":
            ips = detect_lan_ips()
            port = self.server.server_address[1]
            lan_urls = [f"http://{ip}:{port}/" for ip in ips]
            pending_cues = [c.name for c in get_unconverted_cues()]
            with CONVERT_LOCK:
                conv_snapshot = dict(CONVERT_STATE)
            return self.send_json({
                "bios": list_bios(),
                "lanUrls": lan_urls,
                "port": port,
                "threadsEnabled": bool(getattr(self.server, "enable_threads", False)),
                "chdmanAvailable": find_chdman() is not None,
                "pendingCues": pending_cues,
                "convertStatus": conv_snapshot,
                "python": True,
            })
        if endpoint == "/api/convert/status":
            with CONVERT_LOCK:
                return self.send_json(dict(CONVERT_STATE))
        if endpoint == "/api/storage":
            backups = get_redundant_backups()
            items = []
            total = 0
            for bp in backups:
                try:
                    sz = bp.stat().st_size
                except OSError:
                    sz = 0
                total += sz
                items.append({"file": bp.name, "size": sz})
            return self.send_json({"backups": items, "reclaimableBytes": total})
        if endpoint == "/api/games":
            return self.send_json(list_games())
        if endpoint == "/api/game-stats":
            return self.send_json(get_game_stats())
        return self._serve_static_with_range(head_only=False)

    def do_POST(self):
        from urllib.parse import parse_qs
        endpoint, _, query_str = self.path.partition("?")
        if endpoint == "/api/game-play":
            game_file = parse_qs(query_str).get("game", [""])[0]
            if not game_file or game_file.split("/").pop() != game_file or ".." in game_file:
                return self.send_json({"error": "Neplatny nazev hry."}, 400)
            if not any(game["file"] == game_file for game in list_games()):
                return self.send_json({"error": "Hra nebyla nalezena."}, 404)
            count = increment_game_stat(game_file)
            return self.send_json({"game": game_file, "count": count})
        if endpoint == "/api/storage/delete-backups":
            backups = get_redundant_backups()
            deleted = []
            freed = 0
            for bp in backups:
                try:
                    if bp.resolve().parent != GAMES.resolve():
                        continue
                    sz = bp.stat().st_size
                    bp.unlink()
                    deleted.append(bp.name)
                    freed += sz
                except OSError:
                    pass
            return self.send_json({"ok": True, "deleted": deleted, "freedBytes": freed})
        if endpoint == "/api/cover":
            qs = parse_qs(query_str)
            game_file = (qs.get("game") or [""])[0]
            ext = ((qs.get("ext") or [""])[0]).lower()
            if not game_file or "/" in game_file or "\\" in game_file or ".." in game_file:
                return self.send_json({"error": "Neplatný název hry."}, 400)
            if ext not in COVER_EXTS:
                return self.send_json({"error": "Nepodporovaný formát obrázku (.png, .jpg, .jpeg, .webp)."}, 400)
            game_path = GAMES / game_file
            if not game_path.is_file() or game_path.resolve().parent != GAMES.resolve():
                return self.send_json({"error": "Hra nebyla nalezena."}, 404)
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                length = 0
            if length <= 0 or length > 10 * 1024 * 1024:
                return self.send_json({"error": "Obrázek je prázdný nebo větší než 10 MB."}, 413)
            img_data = self.rfile.read(length)
            stem = game_path.stem
            # Remove any previous cover for the same game
            for old_ext in COVER_EXTS:
                old_cov = GAMES / (stem + old_ext)
                if old_cov.is_file() and old_cov.resolve().parent == GAMES.resolve():
                    try:
                        old_cov.unlink()
                    except OSError:
                        pass
            target = GAMES / (stem + ext)
            target.write_bytes(img_data)
            return self.send_json({"ok": True, "cover": target.name})
        if endpoint == "/api/convert":
            chdman_bin = find_chdman()
            if not chdman_bin:
                return self.send_json({"error": "chdman.exe nebyl nalezen ve složce serveru."}, 400)
            cues = get_unconverted_cues()
            if not cues:
                return self.send_json({"ok": True, "message": "Všechny .CUE hry už mají svoji .CHD verzi.", "started": False})
            with CONVERT_LOCK:
                if CONVERT_STATE["running"]:
                    return self.send_json({"ok": True, "message": CONVERT_STATE["message"], "started": False})
                CONVERT_STATE["running"] = True
                CONVERT_STATE["current"] = cues[0].name
                CONVERT_STATE["converted"] = []
                CONVERT_STATE["errors"] = []
                CONVERT_STATE["message"] = f"Spouštím převod {len(cues)} her do .CHD…"
            worker = threading.Thread(target=_run_convert_worker, args=(chdman_bin, cues), daemon=True)
            worker.start()
            return self.send_json({"ok": True, "started": True, "count": len(cues), "message": f"Převod {len(cues)} her spuštěn na pozadí."})
        if endpoint != "/api/upload":
            return self.send_json({"error": "Neznámý požadavek."}, 404)
        ctype = self.headers.get("Content-Type", "")
        if "multipart/form-data" not in ctype.lower():
            return self.send_json({"error": "Očekávám nahrání souborů."}, 400)
        boundary = parse_boundary(ctype)
        if not boundary:
            return self.send_json({"error": "Chybí multipart boundary."}, 400)
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_UPLOAD_BYTES:
            return self.send_json({"error": "Soubor je prázdný nebo příliš velký (limit 2 GB na požadavek)."}, 413)

        saved = stream_multipart_to_games(self.rfile, length, boundary)
        if not saved:
            return self.send_json({
                "error": "Nenašel jsem podporované soubory (.cue, .bin, .chd, .pbp, .iso, .img, .m3u)."
            }, 400)
        launch = next((f for f in saved if Path(f).suffix.lower() in LAUNCHABLE - {".bin"}), None)
        if launch is None:
            launch = next((f for f in saved if Path(f).suffix.lower() == ".bin"), saved[0])
        return self.send_json({"saved": saved, "launch": launch})


def main():
    parser = argparse.ArgumentParser(description="PSX Local Station HTTP Server")
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=8000, help="Port (default: 8000)")
    parser.add_argument("--threads", action="store_true", help="Send COOP/COEP headers for SharedArrayBuffer")
    args = parser.parse_args()

    os.chdir(ROOT)
    server = ReusableThreadingHTTPServer((args.host, args.port), Handler)
    server.enable_threads = args.threads

    lan_ips = detect_lan_ips()
    print("=" * 56)
    print("  PSX Local Station běží!")
    print(f"  Na tomto PC:  http://127.0.0.1:{args.port}/")
    if lan_ips:
        for ip in lan_ips:
            print(f"  Na TV / síti: http://{ip}:{args.port}/?tv=1")
    else:
        print("  Na TV / síti: nebyla nalezena aktivní LAN IP adresa.")
    print("  Režim vláken: " + ("COOP/COEP (jen localhost/HTTPS)" if args.threads else "kompatibilní (doporučeno pro TV)"))
    print("  Podpora Range (206) + streamovací upload: ZAPNUTO")
    print("  Ukončení: Ctrl+C")
    print("=" * 56)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer ukončen.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

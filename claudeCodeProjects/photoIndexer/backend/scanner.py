import json
import os
import subprocess
from datetime import datetime, timezone

import piexif

PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv"}


def find_media_files(root_folder):
    media_files = []
    for dirpath, _dirnames, filenames in os.walk(root_folder):
        for filename in filenames:
            ext = os.path.splitext(filename)[1].lower()
            if ext in PHOTO_EXTENSIONS or ext in VIDEO_EXTENSIONS:
                abs_path = os.path.join(dirpath, filename)
                rel_path = os.path.relpath(abs_path, root_folder).replace(os.sep, "/")
                media_files.append(rel_path)
    return sorted(media_files)


def media_type_for(rel_path):
    ext = os.path.splitext(rel_path)[1].lower()
    if ext in PHOTO_EXTENSIONS:
        return "photo"
    if ext in VIDEO_EXTENSIONS:
        return "video"
    return None


def needs_processing(rel_path, root_folder, existing_entry):
    abs_path = os.path.join(root_folder, rel_path)
    stat = os.stat(abs_path)
    if existing_entry is None:
        return True
    return (
        existing_entry.get("size") != stat.st_size
        or existing_entry.get("mtime") != stat.st_mtime
    )


def extract_photo_metadata(abs_path):
    created_at = None
    gps = None

    try:
        exif_dict = piexif.load(abs_path)
    except Exception:
        exif_dict = None

    if exif_dict:
        raw_date = exif_dict.get("Exif", {}).get(piexif.ExifIFD.DateTimeOriginal)
        if raw_date:
            if isinstance(raw_date, bytes):
                raw_date = raw_date.decode("ascii")
            try:
                created_at = datetime.strptime(raw_date, "%Y:%m:%d %H:%M:%S").isoformat()
            except ValueError:
                pass

        gps = _parse_gps_ifd(exif_dict.get("GPS", {}))

    if created_at is None:
        created_at = datetime.fromtimestamp(os.path.getctime(abs_path)).isoformat()

    return {"created_at": created_at, "gps": gps}


def _parse_gps_ifd(gps_ifd):
    lat = gps_ifd.get(piexif.GPSIFD.GPSLatitude)
    lat_ref = gps_ifd.get(piexif.GPSIFD.GPSLatitudeRef)
    lon = gps_ifd.get(piexif.GPSIFD.GPSLongitude)
    lon_ref = gps_ifd.get(piexif.GPSIFD.GPSLongitudeRef)

    if not lat or not lon or not lat_ref or not lon_ref:
        return None

    def to_degrees(dms):
        d = dms[0][0] / dms[0][1]
        m = dms[1][0] / dms[1][1]
        s = dms[2][0] / dms[2][1]
        return d + m / 60.0 + s / 3600.0

    lat_deg = to_degrees(lat)
    lon_deg = to_degrees(lon)

    if isinstance(lat_ref, bytes):
        lat_ref = lat_ref.decode("ascii")
    if isinstance(lon_ref, bytes):
        lon_ref = lon_ref.decode("ascii")

    if lat_ref == "S":
        lat_deg = -lat_deg
    if lon_ref == "W":
        lon_deg = -lon_deg

    return {"lat": round(lat_deg, 6), "lon": round(lon_deg, 6)}


def extract_video_metadata(abs_path):
    result = {"created_at": None, "duration": None, "resolution": None}

    cmd = [
        "ffprobe", "-v", "quiet", "-print_format", "json",
        "-show_format", "-show_streams", abs_path,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        data = json.loads(proc.stdout)
    except (subprocess.TimeoutExpired, FileNotFoundError, json.JSONDecodeError):
        data = {}

    fmt = data.get("format", {})
    duration = fmt.get("duration")
    if duration:
        result["duration"] = float(duration)

    raw_date = fmt.get("tags", {}).get("creation_time")
    if raw_date:
        try:
            parsed = datetime.strptime(raw_date, "%Y-%m-%dT%H:%M:%S.%fZ")
            result["created_at"] = parsed.replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            pass

    for stream in data.get("streams", []):
        if stream.get("codec_type") == "video":
            width, height = stream.get("width"), stream.get("height")
            if width and height:
                result["resolution"] = f"{width}x{height}"
            break

    if result["created_at"] is None:
        result["created_at"] = datetime.fromtimestamp(os.path.getctime(abs_path)).isoformat()

    return result

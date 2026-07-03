import os

import pytest

from backend import scanner


def test_find_media_files_finds_nested_photos_and_videos(tmp_path):
    (tmp_path / "2019" / "summer").mkdir(parents=True)
    (tmp_path / "2019" / "summer" / "a.jpg").write_bytes(b"fake")
    (tmp_path / "clip.mp4").write_bytes(b"fake")
    (tmp_path / "notes.txt").write_bytes(b"fake")

    result = scanner.find_media_files(str(tmp_path))

    assert result == ["2019/summer/a.jpg", "clip.mp4"]


def test_media_type_for_photo_extension():
    assert scanner.media_type_for("a.JPG") == "photo"
    assert scanner.media_type_for("a.png") == "photo"


def test_media_type_for_video_extension():
    assert scanner.media_type_for("a.mp4") == "video"
    assert scanner.media_type_for("a.MOV") == "video"


def test_media_type_for_unknown_extension():
    assert scanner.media_type_for("a.txt") is None


def test_needs_processing_true_when_no_existing_entry(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")

    assert scanner.needs_processing("a.jpg", str(tmp_path), None) is True


def test_needs_processing_false_when_size_and_mtime_match(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")
    stat = os.stat(file_path)
    existing = {"size": stat.st_size, "mtime": stat.st_mtime}

    assert scanner.needs_processing("a.jpg", str(tmp_path), existing) is False


def test_needs_processing_true_when_size_differs(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")
    stat = os.stat(file_path)
    existing = {"size": stat.st_size + 1, "mtime": stat.st_mtime}

    assert scanner.needs_processing("a.jpg", str(tmp_path), existing) is True


import piexif
from PIL import Image


def _make_test_jpeg(path, date_str=None, lat=None, lon=None, lat_ref="N", lon_ref="E"):
    img = Image.new("RGB", (10, 10), color="red")
    exif_dict = {"0th": {}, "Exif": {}, "GPS": {}, "1st": {}, "thumbnail": None}

    if date_str:
        exif_dict["Exif"][piexif.ExifIFD.DateTimeOriginal] = date_str

    if lat is not None and lon is not None:
        def to_rational(value):
            deg = int(value)
            minute_full = (value - deg) * 60
            minute = int(minute_full)
            sec = round((minute_full - minute) * 60 * 100)
            return [(deg, 1), (minute, 1), (sec, 100)]

        exif_dict["GPS"][piexif.GPSIFD.GPSLatitudeRef] = lat_ref
        exif_dict["GPS"][piexif.GPSIFD.GPSLatitude] = to_rational(lat)
        exif_dict["GPS"][piexif.GPSIFD.GPSLongitudeRef] = lon_ref
        exif_dict["GPS"][piexif.GPSIFD.GPSLongitude] = to_rational(lon)

    exif_bytes = piexif.dump(exif_dict)
    img.save(path, "jpeg", exif=exif_bytes)


def test_extract_photo_metadata_reads_date_and_gps(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00", lat=32.08, lon=34.78)

    result = scanner.extract_photo_metadata(str(path))

    assert result["created_at"] == "2019-07-14T15:22:00"
    assert result["gps"]["lat"] == pytest.approx(32.08, abs=0.001)
    assert result["gps"]["lon"] == pytest.approx(34.78, abs=0.001)


def test_extract_photo_metadata_handles_south_west_refs(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00", lat=32.08, lon=34.78, lat_ref="S", lon_ref="W")

    result = scanner.extract_photo_metadata(str(path))

    assert result["gps"]["lat"] == pytest.approx(-32.08, abs=0.001)
    assert result["gps"]["lon"] == pytest.approx(-34.78, abs=0.001)


def test_extract_photo_metadata_no_gps_returns_none(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00")

    result = scanner.extract_photo_metadata(str(path))

    assert result["gps"] is None


def test_extract_photo_metadata_falls_back_to_file_ctime_when_no_exif_date(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path))

    result = scanner.extract_photo_metadata(str(path))

    assert result["created_at"] is not None

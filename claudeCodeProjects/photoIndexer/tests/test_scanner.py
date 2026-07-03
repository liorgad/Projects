import os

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

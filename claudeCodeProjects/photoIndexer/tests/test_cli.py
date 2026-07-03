import os

from backend import cli, storage


def _write_jpeg(path):
    from PIL import Image
    Image.new("RGB", (50, 50), color="green").save(path)


def test_run_scan_indexes_new_photo_with_known_face(tmp_path, monkeypatch):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _write_jpeg(str(photos_dir / "a.jpg"))

    data_dir = tmp_path / "data"

    def fake_detect_faces(abs_path):
        return [{"embedding": [1.0, 0.0], "facial_area": {"x": 0, "y": 0, "w": 10, "h": 10}}]

    monkeypatch.setattr(cli.face_pipeline, "detect_faces", fake_detect_faces)

    # Pre-seed the gallery so the face matches immediately (no review needed).
    os.makedirs(data_dir, exist_ok=True)
    storage.save_gallery(str(data_dir / "gallery.json"), {"Alice": [[1.0, 0.0]]})

    cli.run_scan(str(photos_dir), str(data_dir))

    index = storage.load_index(str(data_dir / "index.jsonl"))
    assert index["a.jpg"]["people"] == ["Alice"]
    assert index["a.jpg"]["status"] == "processed"
    assert index["a.jpg"]["media_type"] == "photo"


def test_run_scan_queues_unknown_face_for_review(tmp_path, monkeypatch):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _write_jpeg(str(photos_dir / "a.jpg"))

    data_dir = tmp_path / "data"

    def fake_detect_faces(abs_path):
        return [{"embedding": [1.0, 0.0], "facial_area": {"x": 0, "y": 0, "w": 10, "h": 10}}]

    def fake_save_face_crop(abs_path, facial_area, output_path):
        os.makedirs(os.path.dirname(output_path), exist_ok=True)
        with open(output_path, "wb") as f:
            f.write(b"fake-crop")

    monkeypatch.setattr(cli.face_pipeline, "detect_faces", fake_detect_faces)
    monkeypatch.setattr(cli.face_pipeline, "save_face_crop", fake_save_face_crop)

    cli.run_scan(str(photos_dir), str(data_dir))

    index = storage.load_index(str(data_dir / "index.jsonl"))
    queue = storage.load_review_queue(str(data_dir / "review_queue.json"))

    assert index["a.jpg"]["status"] == "pending_review"
    assert index["a.jpg"]["people"] == []
    assert len(queue["clusters"]) == 1
    assert queue["clusters"][0]["source_files"] == ["a.jpg"]


def test_run_scan_skips_unchanged_file_on_second_run(tmp_path, monkeypatch):
    photos_dir = tmp_path / "photos"
    photos_dir.mkdir()
    _write_jpeg(str(photos_dir / "a.jpg"))

    data_dir = tmp_path / "data"

    call_count = {"n": 0}

    def fake_detect_faces(abs_path):
        call_count["n"] += 1
        return []

    monkeypatch.setattr(cli.face_pipeline, "detect_faces", fake_detect_faces)

    cli.run_scan(str(photos_dir), str(data_dir))
    cli.run_scan(str(photos_dir), str(data_dir))

    assert call_count["n"] == 1


def test_run_scan_records_video_metadata_only(tmp_path, monkeypatch):
    videos_dir = tmp_path / "videos"
    videos_dir.mkdir()
    (videos_dir / "clip.mp4").write_bytes(b"fake")

    data_dir = tmp_path / "data"

    monkeypatch.setattr(
        cli.scanner, "extract_video_metadata",
        lambda abs_path: {"created_at": "2020-01-01T00:00:00", "duration": 5.0, "resolution": "640x480"},
    )

    cli.run_scan(str(videos_dir), str(data_dir))

    index = storage.load_index(str(data_dir / "index.jsonl"))
    assert index["clip.mp4"]["status"] == "metadata_only"
    assert index["clip.mp4"]["media_type"] == "video"

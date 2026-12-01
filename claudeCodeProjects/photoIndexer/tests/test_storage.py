import json
import os

from backend import storage


def test_load_index_returns_empty_dict_when_file_missing(tmp_path):
    result = storage.load_index(str(tmp_path / "index.jsonl"))
    assert result == {}


def test_save_and_load_index_round_trip(tmp_path):
    index_path = str(tmp_path / "index.jsonl")
    entries = {
        "a.jpg": {"path": "a.jpg", "status": "processed"},
        "b.jpg": {"path": "b.jpg", "status": "pending_review"},
    }

    storage.save_index(index_path, entries)
    loaded = storage.load_index(index_path)

    assert loaded == entries


def test_save_index_writes_one_json_object_per_line(tmp_path):
    index_path = str(tmp_path / "index.jsonl")
    storage.save_index(index_path, {"a.jpg": {"path": "a.jpg"}})

    with open(index_path, "r", encoding="utf-8") as f:
        lines = [line for line in f.read().splitlines() if line]

    assert len(lines) == 1
    assert json.loads(lines[0]) == {"path": "a.jpg"}


def test_load_gallery_returns_empty_dict_when_file_missing(tmp_path):
    result = storage.load_gallery(str(tmp_path / "gallery.json"))
    assert result == {}


def test_save_and_load_gallery_round_trip(tmp_path):
    gallery_path = str(tmp_path / "gallery.json")
    gallery = {"Alice": [[0.1, 0.2, 0.3]]}

    storage.save_gallery(gallery_path, gallery)
    loaded = storage.load_gallery(gallery_path)

    assert loaded == gallery


def test_load_review_queue_returns_empty_clusters_when_file_missing(tmp_path):
    result = storage.load_review_queue(str(tmp_path / "review_queue.json"))
    assert result == {"clusters": []}


def test_save_and_load_review_queue_round_trip(tmp_path):
    queue_path = str(tmp_path / "review_queue.json")
    queue = {"clusters": [{"cluster_id": "c1", "crop_paths": [], "source_files": ["a.jpg"], "embeddings": [[0.1]]}]}

    storage.save_review_queue(queue_path, queue)
    loaded = storage.load_review_queue(queue_path)

    assert loaded == queue

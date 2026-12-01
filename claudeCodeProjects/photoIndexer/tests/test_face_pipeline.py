from backend import face_pipeline


def test_cosine_distance_identical_vectors_is_zero():
    assert face_pipeline.cosine_distance([1.0, 0.0], [1.0, 0.0]) == 0.0


def test_cosine_distance_orthogonal_vectors_is_one():
    assert face_pipeline.cosine_distance([1.0, 0.0], [0.0, 1.0]) == 1.0


def test_match_to_gallery_returns_name_within_threshold():
    gallery = {"Alice": [[1.0, 0.0, 0.0]]}

    result = face_pipeline.match_to_gallery([0.99, 0.01, 0.0], gallery)

    assert result == "Alice"


def test_match_to_gallery_returns_none_when_no_close_match():
    gallery = {"Alice": [[1.0, 0.0, 0.0]]}

    result = face_pipeline.match_to_gallery([0.0, 1.0, 0.0], gallery)

    assert result is None


def test_match_to_gallery_picks_closest_person_among_several():
    gallery = {
        "Alice": [[1.0, 0.0, 0.0]],
        "Bob": [[0.0, 1.0, 0.0]],
    }

    result = face_pipeline.match_to_gallery([0.02, 0.98, 0.0], gallery)

    assert result == "Bob"


def test_match_to_gallery_empty_gallery_returns_none():
    result = face_pipeline.match_to_gallery([1.0, 0.0, 0.0], {})

    assert result is None


def test_assign_to_cluster_creates_new_cluster_when_none_exist():
    clusters = []

    cluster = face_pipeline.assign_to_cluster([1.0, 0.0, 0.0], "a.jpg", clusters)

    assert len(clusters) == 1
    assert cluster["source_files"] == ["a.jpg"]
    assert cluster["embeddings"] == [[1.0, 0.0, 0.0]]
    assert cluster["crop_paths"] == []
    assert "cluster_id" in cluster


def test_assign_to_cluster_merges_similar_face_into_existing_cluster():
    clusters = []
    face_pipeline.assign_to_cluster([1.0, 0.0, 0.0], "a.jpg", clusters)

    cluster = face_pipeline.assign_to_cluster([0.99, 0.01, 0.0], "b.jpg", clusters)

    assert len(clusters) == 1
    assert cluster["source_files"] == ["a.jpg", "b.jpg"]
    assert len(cluster["embeddings"]) == 2


def test_assign_to_cluster_creates_separate_cluster_for_dissimilar_face():
    clusters = []
    face_pipeline.assign_to_cluster([1.0, 0.0, 0.0], "a.jpg", clusters)

    cluster = face_pipeline.assign_to_cluster([0.0, 1.0, 0.0], "b.jpg", clusters)

    assert len(clusters) == 2
    assert cluster["source_files"] == ["b.jpg"]


def test_assign_to_cluster_does_not_duplicate_source_file():
    clusters = []
    face_pipeline.assign_to_cluster([1.0, 0.0, 0.0], "a.jpg", clusters)

    cluster = face_pipeline.assign_to_cluster([0.99, 0.01, 0.0], "a.jpg", clusters)

    assert cluster["source_files"] == ["a.jpg"]


def test_assign_to_cluster_picks_closest_among_multiple_clusters():
    clusters = []
    face_pipeline.assign_to_cluster([1.0, 0.0, 0.0], "a.jpg", clusters)
    face_pipeline.assign_to_cluster([0.0, 1.0, 0.0], "b.jpg", clusters)

    cluster = face_pipeline.assign_to_cluster([0.05, 0.95, 0.0], "c.jpg", clusters)

    assert len(clusters) == 2
    assert cluster["source_files"] == ["b.jpg", "c.jpg"]


import sys
import types

from PIL import Image


def test_detect_faces_returns_embeddings_and_facial_areas(monkeypatch):
    fake_deepface_module = types.ModuleType("deepface")

    class FakeDeepFace:
        @staticmethod
        def represent(img_path, model_name, detector_backend, enforce_detection):
            return [
                {"embedding": [0.1, 0.2], "facial_area": {"x": 1, "y": 2, "w": 3, "h": 4}, "face_confidence": 0.9},
            ]

    fake_deepface_module.DeepFace = FakeDeepFace
    monkeypatch.setitem(sys.modules, "deepface", fake_deepface_module)

    result = face_pipeline.detect_faces("dummy/path.jpg")

    assert result == [{"embedding": [0.1, 0.2], "facial_area": {"x": 1, "y": 2, "w": 3, "h": 4}}]


def test_detect_faces_filters_out_zero_confidence_placeholder(monkeypatch):
    fake_deepface_module = types.ModuleType("deepface")

    class FakeDeepFace:
        @staticmethod
        def represent(img_path, model_name, detector_backend, enforce_detection):
            return [
                {"embedding": [0.0, 0.0], "facial_area": {"x": 0, "y": 0, "w": 0, "h": 0}, "face_confidence": 0},
            ]

    fake_deepface_module.DeepFace = FakeDeepFace
    monkeypatch.setitem(sys.modules, "deepface", fake_deepface_module)

    result = face_pipeline.detect_faces("dummy/path.jpg")

    assert result == []


def test_detect_faces_returns_empty_list_on_error(monkeypatch):
    fake_deepface_module = types.ModuleType("deepface")

    class FakeDeepFace:
        @staticmethod
        def represent(img_path, model_name, detector_backend, enforce_detection):
            raise ValueError("no face found")

    fake_deepface_module.DeepFace = FakeDeepFace
    monkeypatch.setitem(sys.modules, "deepface", fake_deepface_module)

    result = face_pipeline.detect_faces("dummy/path.jpg")

    assert result == []


def test_save_face_crop_writes_cropped_image(tmp_path):
    source_path = tmp_path / "source.jpg"
    Image.new("RGB", (100, 100), color="blue").save(source_path)
    output_path = tmp_path / "crops" / "face.jpg"

    face_pipeline.save_face_crop(str(source_path), {"x": 10, "y": 10, "w": 20, "h": 20}, str(output_path))

    assert output_path.exists()
    with Image.open(output_path) as cropped:
        assert cropped.size == (20, 20)

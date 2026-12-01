from backend import review


def _sample_state():
    index = {
        "a.jpg": {"path": "a.jpg", "people": [], "status": "pending_review"},
        "b.jpg": {"path": "b.jpg", "people": [], "status": "pending_review"},
    }
    gallery = {}
    queue = {
        "clusters": [
            {"cluster_id": "c1", "crop_paths": ["c1_0.jpg"], "source_files": ["a.jpg", "b.jpg"], "embeddings": [[1.0, 0.0]]},
        ]
    }
    return index, gallery, queue


def test_apply_label_adds_name_to_gallery_and_affected_files():
    index, gallery, queue = _sample_state()

    found = review.apply_label("c1", "Alice", index, gallery, queue)

    assert found is True
    assert gallery["Alice"] == [[1.0, 0.0]]
    assert index["a.jpg"]["people"] == ["Alice"]
    assert index["b.jpg"]["people"] == ["Alice"]


def test_apply_label_marks_files_processed_when_no_other_pending_clusters():
    index, gallery, queue = _sample_state()

    review.apply_label("c1", "Alice", index, gallery, queue)

    assert index["a.jpg"]["status"] == "processed"
    assert index["b.jpg"]["status"] == "processed"
    assert queue["clusters"] == []


def test_apply_label_keeps_file_pending_if_another_cluster_still_references_it():
    index, gallery, queue = _sample_state()
    queue["clusters"].append(
        {"cluster_id": "c2", "crop_paths": [], "source_files": ["a.jpg"], "embeddings": [[0.0, 1.0]]}
    )

    review.apply_label("c1", "Alice", index, gallery, queue)

    assert index["a.jpg"]["status"] == "pending_review"
    assert index["b.jpg"]["status"] == "processed"


def test_apply_label_returns_false_for_unknown_cluster():
    index, gallery, queue = _sample_state()

    found = review.apply_label("does-not-exist", "Alice", index, gallery, queue)

    assert found is False


def test_apply_ignore_removes_cluster_without_adding_name():
    index, gallery, queue = _sample_state()

    found = review.apply_ignore("c1", index, queue)

    assert found is True
    assert index["a.jpg"]["people"] == []
    assert index["a.jpg"]["status"] == "processed"
    assert queue["clusters"] == []


def test_apply_ignore_returns_false_for_unknown_cluster():
    index, gallery, queue = _sample_state()

    found = review.apply_ignore("does-not-exist", index, queue)

    assert found is False

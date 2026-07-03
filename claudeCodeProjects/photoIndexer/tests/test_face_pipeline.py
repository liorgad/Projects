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

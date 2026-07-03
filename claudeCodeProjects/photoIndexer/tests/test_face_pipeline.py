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

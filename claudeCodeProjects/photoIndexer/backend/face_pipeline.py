import math
import os
import uuid

# DeepFace's published cosine-distance threshold for the Facenet512 model.
MATCH_THRESHOLD = 0.30
CLUSTER_THRESHOLD = 0.30


def cosine_distance(a, b):
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0 or norm_b == 0:
        return 1.0
    return 1.0 - dot / (norm_a * norm_b)


def match_to_gallery(embedding, gallery):
    best_name = None
    best_distance = None

    for name, embeddings in gallery.items():
        for known_embedding in embeddings:
            distance = cosine_distance(embedding, known_embedding)
            if best_distance is None or distance < best_distance:
                best_distance = distance
                best_name = name

    if best_distance is not None and best_distance < MATCH_THRESHOLD:
        return best_name
    return None

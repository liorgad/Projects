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


def _centroid(embeddings):
    if not embeddings:
        raise ValueError("Cannot compute centroid of empty embeddings list")
    length = len(embeddings[0])
    sums = [0.0] * length
    for emb in embeddings:
        for i, value in enumerate(emb):
            sums[i] += value
    return [s / len(embeddings) for s in sums]


def assign_to_cluster(embedding, source_file, clusters):
    best_cluster = None
    best_distance = None

    for cluster in clusters:
        centroid = _centroid(cluster["embeddings"])
        distance = cosine_distance(embedding, centroid)
        if best_distance is None or distance < best_distance:
            best_distance = distance
            best_cluster = cluster

    if best_cluster is not None and best_distance < CLUSTER_THRESHOLD:
        best_cluster["embeddings"].append(embedding)
        if source_file not in best_cluster["source_files"]:
            best_cluster["source_files"].append(source_file)
        return best_cluster

    new_cluster = {
        "cluster_id": uuid.uuid4().hex[:8],
        "crop_paths": [],
        "source_files": [source_file],
        "embeddings": [embedding],
    }
    clusters.append(new_cluster)
    return new_cluster

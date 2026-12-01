def apply_label(cluster_id, name, index, gallery, queue):
    cluster = _pop_cluster(queue, cluster_id)
    if cluster is None:
        return False

    gallery.setdefault(name, []).extend(cluster["embeddings"])

    for path in cluster["source_files"]:
        entry = index.get(path)
        if entry is None:
            continue
        if name not in entry["people"]:
            entry["people"].append(name)

    _recompute_status(index, queue, cluster["source_files"])
    return True


def apply_ignore(cluster_id, index, queue):
    cluster = _pop_cluster(queue, cluster_id)
    if cluster is None:
        return False

    _recompute_status(index, queue, cluster["source_files"])
    return True


def _pop_cluster(queue, cluster_id):
    clusters = queue["clusters"]
    for i, cluster in enumerate(clusters):
        if cluster["cluster_id"] == cluster_id:
            return clusters.pop(i)
    return None


def _recompute_status(index, queue, files):
    for path in files:
        entry = index.get(path)
        if entry is None:
            continue
        still_pending = any(path in c["source_files"] for c in queue["clusters"])
        entry["status"] = "pending_review" if still_pending else "processed"

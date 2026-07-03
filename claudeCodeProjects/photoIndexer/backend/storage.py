import json
import os


def load_index(index_path):
    entries = {}
    if not os.path.exists(index_path):
        return entries
    with open(index_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            entry = json.loads(line)
            entries[entry["path"]] = entry
    return entries


def save_index(index_path, entries):
    os.makedirs(os.path.dirname(index_path) or ".", exist_ok=True)
    with open(index_path, "w", encoding="utf-8") as f:
        for path in sorted(entries.keys()):
            f.write(json.dumps(entries[path]) + "\n")


def load_gallery(gallery_path):
    if not os.path.exists(gallery_path):
        return {}
    with open(gallery_path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_gallery(gallery_path, gallery):
    os.makedirs(os.path.dirname(gallery_path) or ".", exist_ok=True)
    with open(gallery_path, "w", encoding="utf-8") as f:
        json.dump(gallery, f)


def load_review_queue(queue_path):
    if not os.path.exists(queue_path):
        return {"clusters": []}
    with open(queue_path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_review_queue(queue_path, queue):
    os.makedirs(os.path.dirname(queue_path) or ".", exist_ok=True)
    with open(queue_path, "w", encoding="utf-8") as f:
        json.dump(queue, f)

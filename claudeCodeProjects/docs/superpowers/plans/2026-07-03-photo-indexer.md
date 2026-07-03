# Photo Indexer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a local, non-destructive photo/video metadata indexer that recognizes people across a photo library (with human review for unknown faces) and writes an LLM-readable `index.jsonl`.

**Architecture:** A Python backend (`photoIndexer/backend/`) scans a folder tree, extracts EXIF/GPS/video metadata, and runs DeepFace face recognition against a growing named "gallery," queuing unmatched faces for human review. A Flask app serves both a JSON API for that review queue and a built React (Vite) frontend on one port. Three flat files (`index.jsonl`, `gallery.json`, `review_queue.json`) are the entire persistence layer — no database.

**Tech Stack:** Python 3.13, Flask, DeepFace, Pillow, piexif, pytest; React 18 + Vite for the frontend.

Full design rationale: `docs/superpowers/specs/2026-07-03-photo-indexer-design.md`.

---

## Task 1: Project Scaffolding

**Files:**
- Create: `photoIndexer/requirements.txt`
- Create: `photoIndexer/.gitignore`
- Create: `photoIndexer/backend/__init__.py`
- Create: `photoIndexer/data/.gitkeep`

- [ ] **Step 1: Create the directory structure and dependency list**

```bash
mkdir -p photoIndexer/backend photoIndexer/frontend/src photoIndexer/tests photoIndexer/data
```

Create `photoIndexer/requirements.txt`:

```
flask>=3.0.0
deepface>=0.0.93
pillow>=10.0.0
piexif>=1.1.3
pytest>=8.0.0
```

- [ ] **Step 2: Create `.gitignore`**

Create `photoIndexer/.gitignore`:

```
data/*
!data/.gitkeep
backend/static_dist/
frontend/node_modules/
frontend/dist/
__pycache__/
*.pyc
.pytest_cache/
```

- [ ] **Step 3: Create the empty package marker and data placeholder**

Create `photoIndexer/backend/__init__.py` (empty file).

Create `photoIndexer/data/.gitkeep` (empty file).

- [ ] **Step 4: Install dependencies and verify**

Run: `cd photoIndexer && pip install -r requirements.txt`
Expected: all packages install without error (DeepFace will pull in tensorflow, opencv-python, etc. as transitive dependencies — this can take a few minutes).

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/requirements.txt photoIndexer/.gitignore photoIndexer/backend/__init__.py photoIndexer/data/.gitkeep
git commit -m "chore: scaffold photoIndexer project structure"
```

---

## Task 2: Storage Layer

**Files:**
- Create: `photoIndexer/backend/storage.py`
- Test: `photoIndexer/tests/test_storage.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_storage.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run (from `e:\Projects\claudeCodeProjects`): `python -m pytest photoIndexer/tests/test_storage.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.storage'` (or similar — module doesn't exist yet)

- [ ] **Step 3: Implement `storage.py`**

Create `photoIndexer/backend/storage.py`:

```python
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_storage.py -v`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/storage.py photoIndexer/tests/test_storage.py
git commit -m "feat: add index/gallery/review-queue storage layer"
```

---

## Task 3: Scanner — File Discovery & Change Detection

**Files:**
- Create: `photoIndexer/backend/scanner.py`
- Test: `photoIndexer/tests/test_scanner.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_scanner.py`:

```python
import os

from backend import scanner


def test_find_media_files_finds_nested_photos_and_videos(tmp_path):
    (tmp_path / "2019" / "summer").mkdir(parents=True)
    (tmp_path / "2019" / "summer" / "a.jpg").write_bytes(b"fake")
    (tmp_path / "clip.mp4").write_bytes(b"fake")
    (tmp_path / "notes.txt").write_bytes(b"fake")

    result = scanner.find_media_files(str(tmp_path))

    assert result == ["2019/summer/a.jpg", "clip.mp4"]


def test_media_type_for_photo_extension():
    assert scanner.media_type_for("a.JPG") == "photo"
    assert scanner.media_type_for("a.png") == "photo"


def test_media_type_for_video_extension():
    assert scanner.media_type_for("a.mp4") == "video"
    assert scanner.media_type_for("a.MOV") == "video"


def test_media_type_for_unknown_extension():
    assert scanner.media_type_for("a.txt") is None


def test_needs_processing_true_when_no_existing_entry(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")

    assert scanner.needs_processing("a.jpg", str(tmp_path), None) is True


def test_needs_processing_false_when_size_and_mtime_match(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")
    stat = os.stat(file_path)
    existing = {"size": stat.st_size, "mtime": stat.st_mtime}

    assert scanner.needs_processing("a.jpg", str(tmp_path), existing) is False


def test_needs_processing_true_when_size_differs(tmp_path):
    file_path = tmp_path / "a.jpg"
    file_path.write_bytes(b"fake")
    stat = os.stat(file_path)
    existing = {"size": stat.st_size + 1, "mtime": stat.st_mtime}

    assert scanner.needs_processing("a.jpg", str(tmp_path), existing) is True
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.scanner'`

- [ ] **Step 3: Implement file discovery in `scanner.py`**

Create `photoIndexer/backend/scanner.py`:

```python
import os

PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png"}
VIDEO_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv"}


def find_media_files(root_folder):
    media_files = []
    for dirpath, _dirnames, filenames in os.walk(root_folder):
        for filename in filenames:
            ext = os.path.splitext(filename)[1].lower()
            if ext in PHOTO_EXTENSIONS or ext in VIDEO_EXTENSIONS:
                abs_path = os.path.join(dirpath, filename)
                rel_path = os.path.relpath(abs_path, root_folder).replace(os.sep, "/")
                media_files.append(rel_path)
    return sorted(media_files)


def media_type_for(rel_path):
    ext = os.path.splitext(rel_path)[1].lower()
    if ext in PHOTO_EXTENSIONS:
        return "photo"
    if ext in VIDEO_EXTENSIONS:
        return "video"
    return None


def needs_processing(rel_path, root_folder, existing_entry):
    abs_path = os.path.join(root_folder, rel_path)
    stat = os.stat(abs_path)
    if existing_entry is None:
        return True
    return (
        existing_entry.get("size") != stat.st_size
        or existing_entry.get("mtime") != stat.st_mtime
    )
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/scanner.py photoIndexer/tests/test_scanner.py
git commit -m "feat: add media file discovery and change detection"
```

---

## Task 4: Scanner — Photo EXIF Metadata

**Files:**
- Modify: `photoIndexer/backend/scanner.py`
- Modify: `photoIndexer/tests/test_scanner.py`

- [ ] **Step 1: Write the failing tests**

Append to `photoIndexer/tests/test_scanner.py`:

```python
import piexif
from PIL import Image


def _make_test_jpeg(path, date_str=None, lat=None, lon=None, lat_ref="N", lon_ref="E"):
    img = Image.new("RGB", (10, 10), color="red")
    exif_dict = {"0th": {}, "Exif": {}, "GPS": {}, "1st": {}, "thumbnail": None}

    if date_str:
        exif_dict["Exif"][piexif.ExifIFD.DateTimeOriginal] = date_str

    if lat is not None and lon is not None:
        def to_rational(value):
            deg = int(value)
            minute_full = (value - deg) * 60
            minute = int(minute_full)
            sec = round((minute_full - minute) * 60 * 100)
            return [(deg, 1), (minute, 1), (sec, 100)]

        exif_dict["GPS"][piexif.GPSIFD.GPSLatitudeRef] = lat_ref
        exif_dict["GPS"][piexif.GPSIFD.GPSLatitude] = to_rational(lat)
        exif_dict["GPS"][piexif.GPSIFD.GPSLongitudeRef] = lon_ref
        exif_dict["GPS"][piexif.GPSIFD.GPSLongitude] = to_rational(lon)

    exif_bytes = piexif.dump(exif_dict)
    img.save(path, "jpeg", exif=exif_bytes)


def test_extract_photo_metadata_reads_date_and_gps(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00", lat=32.08, lon=34.78)

    result = scanner.extract_photo_metadata(str(path))

    assert result["created_at"] == "2019-07-14T15:22:00"
    assert result["gps"]["lat"] == pytest.approx(32.08, abs=0.001)
    assert result["gps"]["lon"] == pytest.approx(34.78, abs=0.001)


def test_extract_photo_metadata_handles_south_west_refs(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00", lat=32.08, lon=34.78, lat_ref="S", lon_ref="W")

    result = scanner.extract_photo_metadata(str(path))

    assert result["gps"]["lat"] == pytest.approx(-32.08, abs=0.001)
    assert result["gps"]["lon"] == pytest.approx(-34.78, abs=0.001)


def test_extract_photo_metadata_no_gps_returns_none(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path), date_str="2019:07:14 15:22:00")

    result = scanner.extract_photo_metadata(str(path))

    assert result["gps"] is None


def test_extract_photo_metadata_falls_back_to_file_ctime_when_no_exif_date(tmp_path):
    path = tmp_path / "a.jpg"
    _make_test_jpeg(str(path))

    result = scanner.extract_photo_metadata(str(path))

    assert result["created_at"] is not None
```

Add `import pytest` to the top of `photoIndexer/tests/test_scanner.py`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v -k extract_photo_metadata`
Expected: FAIL with `AttributeError: module 'backend.scanner' has no attribute 'extract_photo_metadata'`

- [ ] **Step 3: Implement `extract_photo_metadata`**

Add to `photoIndexer/backend/scanner.py` (below the existing functions):

```python
from datetime import datetime

import piexif


def extract_photo_metadata(abs_path):
    created_at = None
    gps = None

    try:
        exif_dict = piexif.load(abs_path)
    except Exception:
        exif_dict = None

    if exif_dict:
        raw_date = exif_dict.get("Exif", {}).get(piexif.ExifIFD.DateTimeOriginal)
        if raw_date:
            if isinstance(raw_date, bytes):
                raw_date = raw_date.decode("ascii")
            try:
                created_at = datetime.strptime(raw_date, "%Y:%m:%d %H:%M:%S").isoformat()
            except ValueError:
                pass

        gps = _parse_gps_ifd(exif_dict.get("GPS", {}))

    if created_at is None:
        created_at = datetime.fromtimestamp(os.path.getctime(abs_path)).isoformat()

    return {"created_at": created_at, "gps": gps}


def _parse_gps_ifd(gps_ifd):
    lat = gps_ifd.get(piexif.GPSIFD.GPSLatitude)
    lat_ref = gps_ifd.get(piexif.GPSIFD.GPSLatitudeRef)
    lon = gps_ifd.get(piexif.GPSIFD.GPSLongitude)
    lon_ref = gps_ifd.get(piexif.GPSIFD.GPSLongitudeRef)

    if not lat or not lon or not lat_ref or not lon_ref:
        return None

    def to_degrees(dms):
        d = dms[0][0] / dms[0][1]
        m = dms[1][0] / dms[1][1]
        s = dms[2][0] / dms[2][1]
        return d + m / 60.0 + s / 3600.0

    lat_deg = to_degrees(lat)
    lon_deg = to_degrees(lon)

    if isinstance(lat_ref, bytes):
        lat_ref = lat_ref.decode("ascii")
    if isinstance(lon_ref, bytes):
        lon_ref = lon_ref.decode("ascii")

    if lat_ref == "S":
        lat_deg = -lat_deg
    if lon_ref == "W":
        lon_deg = -lon_deg

    return {"lat": round(lat_deg, 6), "lon": round(lon_deg, 6)}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v`
Expected: PASS (11 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/scanner.py photoIndexer/tests/test_scanner.py
git commit -m "feat: extract EXIF creation date and GPS coordinates from photos"
```

---

## Task 5: Scanner — Video Metadata via ffprobe

**Files:**
- Modify: `photoIndexer/backend/scanner.py`
- Modify: `photoIndexer/tests/test_scanner.py`

- [ ] **Step 1: Write the failing tests**

Append to `photoIndexer/tests/test_scanner.py`:

```python
import json as json_module


class _FakeCompletedProcess:
    def __init__(self, stdout):
        self.stdout = stdout


def test_extract_video_metadata_parses_duration_resolution_and_date(tmp_path, monkeypatch):
    path = tmp_path / "clip.mp4"
    path.write_bytes(b"fake")

    ffprobe_output = {
        "format": {"duration": "12.5", "tags": {"creation_time": "2020-01-05T10:00:00.000000Z"}},
        "streams": [{"codec_type": "video", "width": 1920, "height": 1080}],
    }

    def fake_run(cmd, capture_output, text, timeout):
        return _FakeCompletedProcess(stdout=json_module.dumps(ffprobe_output))

    monkeypatch.setattr(scanner.subprocess, "run", fake_run)

    result = scanner.extract_video_metadata(str(path))

    assert result["duration"] == 12.5
    assert result["resolution"] == "1920x1080"
    assert result["created_at"] == "2020-01-05T10:00:00+00:00"


def test_extract_video_metadata_falls_back_when_ffprobe_fails(tmp_path, monkeypatch):
    path = tmp_path / "clip.mp4"
    path.write_bytes(b"fake")

    def fake_run(cmd, capture_output, text, timeout):
        raise FileNotFoundError("ffprobe not found")

    monkeypatch.setattr(scanner.subprocess, "run", fake_run)

    result = scanner.extract_video_metadata(str(path))

    assert result["duration"] is None
    assert result["resolution"] is None
    assert result["created_at"] is not None
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v -k extract_video_metadata`
Expected: FAIL with `AttributeError: module 'backend.scanner' has no attribute 'extract_video_metadata'`

- [ ] **Step 3: Implement `extract_video_metadata`**

Add to `photoIndexer/backend/scanner.py`:

```python
import json
import subprocess
from datetime import timezone


def extract_video_metadata(abs_path):
    result = {"created_at": None, "duration": None, "resolution": None}

    cmd = [
        "ffprobe", "-v", "quiet", "-print_format", "json",
        "-show_format", "-show_streams", abs_path,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        data = json.loads(proc.stdout)
    except (subprocess.TimeoutExpired, FileNotFoundError, json.JSONDecodeError):
        data = {}

    fmt = data.get("format", {})
    duration = fmt.get("duration")
    if duration:
        result["duration"] = float(duration)

    raw_date = fmt.get("tags", {}).get("creation_time")
    if raw_date:
        try:
            parsed = datetime.strptime(raw_date, "%Y-%m-%dT%H:%M:%S.%fZ")
            result["created_at"] = parsed.replace(tzinfo=timezone.utc).isoformat()
        except ValueError:
            pass

    for stream in data.get("streams", []):
        if stream.get("codec_type") == "video":
            width, height = stream.get("width"), stream.get("height")
            if width and height:
                result["resolution"] = f"{width}x{height}"
            break

    if result["created_at"] is None:
        result["created_at"] = datetime.fromtimestamp(os.path.getctime(abs_path)).isoformat()

    return result
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_scanner.py -v`
Expected: PASS (13 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/scanner.py photoIndexer/tests/test_scanner.py
git commit -m "feat: extract video duration, resolution, and creation date via ffprobe"
```

---

## Task 6: Face Pipeline — Gallery Matching

**Files:**
- Create: `photoIndexer/backend/face_pipeline.py`
- Test: `photoIndexer/tests/test_face_pipeline.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_face_pipeline.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.face_pipeline'`

- [ ] **Step 3: Implement `cosine_distance` and `match_to_gallery`**

Create `photoIndexer/backend/face_pipeline.py`:

```python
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/face_pipeline.py photoIndexer/tests/test_face_pipeline.py
git commit -m "feat: add cosine-distance gallery matching for known faces"
```

---

## Task 7: Face Pipeline — Unknown Face Clustering

**Files:**
- Modify: `photoIndexer/backend/face_pipeline.py`
- Modify: `photoIndexer/tests/test_face_pipeline.py`

**Note on deviation from the design spec:** the spec's Tech Stack section lists scikit-learn's DBSCAN for clustering, but its Pipeline Logic section actually describes a simpler merge-into-existing-cluster-or-create-new-cluster algorithm. This task implements that greedy nearest-centroid approach directly (no scikit-learn dependency needed) since it's a more direct match for the incremental, across-scans clustering the spec describes, and it's easier to unit-test deterministically with hand-crafted vectors.

- [ ] **Step 1: Write the failing tests**

Append to `photoIndexer/tests/test_face_pipeline.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v -k assign_to_cluster`
Expected: FAIL with `AttributeError: module 'backend.face_pipeline' has no attribute 'assign_to_cluster'`

- [ ] **Step 3: Implement `assign_to_cluster`**

Add to `photoIndexer/backend/face_pipeline.py`:

```python
def _centroid(embeddings):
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v`
Expected: PASS (10 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/face_pipeline.py photoIndexer/tests/test_face_pipeline.py
git commit -m "feat: cluster unmatched faces so similar unknowns are labeled once"
```

---

## Task 8: Face Pipeline — DeepFace Detection & Face Crops

**Files:**
- Modify: `photoIndexer/backend/face_pipeline.py`
- Modify: `photoIndexer/tests/test_face_pipeline.py`

- [ ] **Step 1: Write the failing tests**

Append to `photoIndexer/tests/test_face_pipeline.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v -k "detect_faces or save_face_crop"`
Expected: FAIL with `AttributeError: module 'backend.face_pipeline' has no attribute 'detect_faces'`

- [ ] **Step 3: Implement `detect_faces` and `save_face_crop`**

Add to `photoIndexer/backend/face_pipeline.py`:

```python
def detect_faces(abs_path):
    from deepface import DeepFace

    try:
        faces = DeepFace.represent(
            img_path=abs_path,
            model_name="Facenet512",
            detector_backend="opencv",
            enforce_detection=False,
        )
    except Exception:
        return []

    results = []
    for face in faces:
        # DeepFace returns one all-zero placeholder result (face_confidence == 0)
        # instead of raising when enforce_detection=False and no face is found.
        if face.get("face_confidence", 1.0) == 0:
            continue
        results.append({"embedding": face["embedding"], "facial_area": face["facial_area"]})
    return results


def save_face_crop(abs_path, facial_area, output_path):
    from PIL import Image

    with Image.open(abs_path) as img:
        x, y, w, h = facial_area["x"], facial_area["y"], facial_area["w"], facial_area["h"]
        crop = img.crop((x, y, x + w, y + h))
        os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
        crop.convert("RGB").save(output_path, "JPEG")
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_face_pipeline.py -v`
Expected: PASS (14 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/face_pipeline.py photoIndexer/tests/test_face_pipeline.py
git commit -m "feat: wire up DeepFace detection and face crop extraction"
```

---

## Task 9: Review Logic — Labeling and Ignoring Clusters

**Files:**
- Create: `photoIndexer/backend/review.py`
- Test: `photoIndexer/tests/test_review.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_review.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_review.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.review'`

- [ ] **Step 3: Implement `review.py`**

Create `photoIndexer/backend/review.py`:

```python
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_review.py -v`
Expected: PASS (6 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/review.py photoIndexer/tests/test_review.py
git commit -m "feat: apply human review decisions (label/ignore) to index and gallery"
```

---

## Task 10: CLI — Scan Orchestration

**Files:**
- Create: `photoIndexer/backend/cli.py`
- Test: `photoIndexer/tests/test_cli.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_cli.py`:

```python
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_cli.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.cli'`

- [ ] **Step 3: Implement `cli.py`**

Create `photoIndexer/backend/cli.py`:

```python
import argparse
import os

from backend import face_pipeline, scanner, storage


def run_scan(root_folder, data_dir):
    index_path = os.path.join(data_dir, "index.jsonl")
    gallery_path = os.path.join(data_dir, "gallery.json")
    queue_path = os.path.join(data_dir, "review_queue.json")
    crops_dir = os.path.join(data_dir, "face_crops")

    index = storage.load_index(index_path)
    gallery = storage.load_gallery(gallery_path)
    queue = storage.load_review_queue(queue_path)

    for rel_path in scanner.find_media_files(root_folder):
        existing = index.get(rel_path)
        if not scanner.needs_processing(rel_path, root_folder, existing):
            continue

        abs_path = os.path.join(root_folder, rel_path)
        stat = os.stat(abs_path)
        media_type = scanner.media_type_for(rel_path)

        entry = {
            "path": rel_path,
            "media_type": media_type,
            "size": stat.st_size,
            "mtime": stat.st_mtime,
            "people": [],
        }

        if media_type == "video":
            metadata = scanner.extract_video_metadata(abs_path)
            entry["created_at"] = metadata["created_at"]
            entry["gps"] = None
            entry["status"] = "metadata_only"
        else:
            metadata = scanner.extract_photo_metadata(abs_path)
            entry["created_at"] = metadata["created_at"]
            entry["gps"] = metadata["gps"]

            faces = face_pipeline.detect_faces(abs_path)
            if not faces:
                entry["status"] = "no_faces_detected"
            else:
                has_pending = False
                for face in faces:
                    name = face_pipeline.match_to_gallery(face["embedding"], gallery)
                    if name is not None:
                        entry["people"].append(name)
                        continue

                    has_pending = True
                    cluster = face_pipeline.assign_to_cluster(face["embedding"], rel_path, queue["clusters"])
                    crop_filename = f"{cluster['cluster_id']}_{len(cluster['crop_paths'])}.jpg"
                    crop_path = os.path.join(crops_dir, crop_filename)
                    face_pipeline.save_face_crop(abs_path, face["facial_area"], crop_path)
                    cluster["crop_paths"].append(crop_path)
                entry["status"] = "pending_review" if has_pending else "processed"

        index[rel_path] = entry

    storage.save_index(index_path, index)
    storage.save_gallery(gallery_path, gallery)
    storage.save_review_queue(queue_path, queue)


def main():
    parser = argparse.ArgumentParser(description="Scan a folder and index photo/video metadata")
    subparsers = parser.add_subparsers(dest="command", required=True)

    scan_parser = subparsers.add_parser("scan")
    scan_parser.add_argument("folder")
    scan_parser.add_argument("--data-dir", default="data")

    args = parser.parse_args()

    if args.command == "scan":
        run_scan(args.folder, args.data_dir)


if __name__ == "__main__":
    main()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_cli.py -v`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/cli.py photoIndexer/tests/test_cli.py
git commit -m "feat: add scan CLI orchestrating scanner, face pipeline, and storage"
```

---

## Task 11: Flask API

**Files:**
- Create: `photoIndexer/backend/app.py`
- Test: `photoIndexer/tests/test_app.py`

- [ ] **Step 1: Write the failing tests**

Create `photoIndexer/tests/test_app.py`:

```python
import os

from backend import app as app_module, storage


def _client(tmp_path):
    flask_app = app_module.create_app(data_dir=str(tmp_path))
    flask_app.testing = True
    return flask_app.test_client()


def test_get_review_queue_returns_clusters(tmp_path):
    queue = {
        "clusters": [
            {"cluster_id": "c1", "crop_paths": [str(tmp_path / "face_crops" / "c1_0.jpg")], "source_files": ["a.jpg"], "embeddings": [[1.0]]},
        ]
    }
    storage.save_review_queue(str(tmp_path / "review_queue.json"), queue)

    client = _client(tmp_path)
    response = client.get("/api/review-queue")

    assert response.status_code == 200
    body = response.get_json()
    assert body["clusters"][0]["cluster_id"] == "c1"
    assert body["clusters"][0]["source_files"] == ["a.jpg"]
    assert body["clusters"][0]["crop_urls"] == ["/api/face-crops/c1_0.jpg"]


def test_label_cluster_updates_index_and_gallery(tmp_path):
    storage.save_index(str(tmp_path / "index.jsonl"), {"a.jpg": {"path": "a.jpg", "people": [], "status": "pending_review"}})
    storage.save_gallery(str(tmp_path / "gallery.json"), {})
    storage.save_review_queue(str(tmp_path / "review_queue.json"), {
        "clusters": [{"cluster_id": "c1", "crop_paths": [], "source_files": ["a.jpg"], "embeddings": [[1.0]]}]
    })

    client = _client(tmp_path)
    response = client.post("/api/review-queue/c1/label", json={"name": "Alice"})

    assert response.status_code == 200
    index = storage.load_index(str(tmp_path / "index.jsonl"))
    gallery = storage.load_gallery(str(tmp_path / "gallery.json"))
    assert index["a.jpg"]["people"] == ["Alice"]
    assert gallery["Alice"] == [[1.0]]


def test_label_cluster_missing_name_returns_400(tmp_path):
    storage.save_review_queue(str(tmp_path / "review_queue.json"), {
        "clusters": [{"cluster_id": "c1", "crop_paths": [], "source_files": ["a.jpg"], "embeddings": [[1.0]]}]
    })

    client = _client(tmp_path)
    response = client.post("/api/review-queue/c1/label", json={"name": ""})

    assert response.status_code == 400


def test_label_unknown_cluster_returns_404(tmp_path):
    client = _client(tmp_path)
    response = client.post("/api/review-queue/does-not-exist/label", json={"name": "Alice"})

    assert response.status_code == 404


def test_ignore_cluster_updates_index(tmp_path):
    storage.save_index(str(tmp_path / "index.jsonl"), {"a.jpg": {"path": "a.jpg", "people": [], "status": "pending_review"}})
    storage.save_review_queue(str(tmp_path / "review_queue.json"), {
        "clusters": [{"cluster_id": "c1", "crop_paths": [], "source_files": ["a.jpg"], "embeddings": [[1.0]]}]
    })

    client = _client(tmp_path)
    response = client.post("/api/review-queue/c1/ignore")

    assert response.status_code == 200
    index = storage.load_index(str(tmp_path / "index.jsonl"))
    assert index["a.jpg"]["status"] == "processed"
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python -m pytest photoIndexer/tests/test_app.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'backend.app'`

- [ ] **Step 3: Implement `app.py`**

Create `photoIndexer/backend/app.py`:

```python
import os

from flask import Flask, jsonify, request, send_from_directory

from backend import review, storage

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static_dist")


def create_app(data_dir=None):
    flask_app = Flask(__name__, static_folder=STATIC_DIST, static_url_path="")
    flask_app.config["DATA_DIR"] = data_dir or os.path.join(BASE_DIR, "data")

    def _paths():
        d = flask_app.config["DATA_DIR"]
        return {
            "index": os.path.join(d, "index.jsonl"),
            "gallery": os.path.join(d, "gallery.json"),
            "queue": os.path.join(d, "review_queue.json"),
            "crops": os.path.join(d, "face_crops"),
        }

    @flask_app.route("/")
    def index_page():
        return send_from_directory(STATIC_DIST, "index.html")

    @flask_app.route("/api/review-queue")
    def get_review_queue():
        paths = _paths()
        queue = storage.load_review_queue(paths["queue"])
        clusters = [
            {
                "cluster_id": c["cluster_id"],
                "crop_urls": [f"/api/face-crops/{os.path.basename(p)}" for p in c["crop_paths"]],
                "source_files": c["source_files"],
            }
            for c in queue["clusters"]
        ]
        return jsonify({"clusters": clusters})

    @flask_app.route("/api/face-crops/<path:filename>")
    def get_face_crop(filename):
        return send_from_directory(_paths()["crops"], filename)

    @flask_app.route("/api/review-queue/<cluster_id>/label", methods=["POST"])
    def label_cluster(cluster_id):
        data = request.get_json(force=True, silent=True) or {}
        name = (data.get("name") or "").strip()
        if not name:
            return jsonify({"error": "name is required"}), 400

        paths = _paths()
        index = storage.load_index(paths["index"])
        gallery = storage.load_gallery(paths["gallery"])
        queue = storage.load_review_queue(paths["queue"])

        found = review.apply_label(cluster_id, name, index, gallery, queue)
        if not found:
            return jsonify({"error": "cluster not found"}), 404

        storage.save_index(paths["index"], index)
        storage.save_gallery(paths["gallery"], gallery)
        storage.save_review_queue(paths["queue"], queue)
        return jsonify({"ok": True})

    @flask_app.route("/api/review-queue/<cluster_id>/ignore", methods=["POST"])
    def ignore_cluster(cluster_id):
        paths = _paths()
        index = storage.load_index(paths["index"])
        queue = storage.load_review_queue(paths["queue"])

        found = review.apply_ignore(cluster_id, index, queue)
        if not found:
            return jsonify({"error": "cluster not found"}), 404

        storage.save_index(paths["index"], index)
        storage.save_review_queue(paths["queue"], queue)
        return jsonify({"ok": True})

    return flask_app


app = create_app()

if __name__ == "__main__":
    app.run(port=5000)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `python -m pytest photoIndexer/tests/test_app.py -v`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add photoIndexer/backend/app.py photoIndexer/tests/test_app.py
git commit -m "feat: add Flask API for the face review queue"
```

---

## Task 12: Frontend Scaffolding (Vite + React)

**Files:**
- Create: `photoIndexer/frontend/package.json`
- Create: `photoIndexer/frontend/vite.config.js`
- Create: `photoIndexer/frontend/index.html`
- Create: `photoIndexer/frontend/src/main.jsx`
- Create: `photoIndexer/frontend/src/App.jsx`

- [ ] **Step 1: Create `package.json`**

Create `photoIndexer/frontend/package.json`:

```json
{
  "name": "photo-indexer-frontend",
  "private": true,
  "version": "0.0.1",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build"
  },
  "dependencies": {
    "react": "^18.3.1",
    "react-dom": "^18.3.1"
  },
  "devDependencies": {
    "@vitejs/plugin-react": "^4.3.1",
    "vite": "^5.4.0"
  }
}
```

- [ ] **Step 2: Create `vite.config.js`**

Create `photoIndexer/frontend/vite.config.js`:

```js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: '../backend/static_dist',
    emptyOutDir: true,
  },
  server: {
    proxy: {
      '/api': 'http://localhost:5000',
    },
  },
})
```

- [ ] **Step 3: Create `index.html`**

Create `photoIndexer/frontend/index.html`:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Photo Indexer Review</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.jsx"></script>
  </body>
</html>
```

- [ ] **Step 4: Create `main.jsx` and a placeholder `App.jsx`**

Create `photoIndexer/frontend/src/main.jsx`:

```jsx
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
```

Create `photoIndexer/frontend/src/App.jsx`:

```jsx
export default function App() {
  return <h1>Photo Indexer — Face Review</h1>
}
```

- [ ] **Step 5: Install dependencies and verify the build works**

Run: `cd photoIndexer/frontend && npm install`
Expected: dependencies install without error

Run: `cd photoIndexer/frontend && npm run build`
Expected: build succeeds, and `photoIndexer/backend/static_dist/index.html` exists

- [ ] **Step 6: Commit**

```bash
git add photoIndexer/frontend/package.json photoIndexer/frontend/vite.config.js photoIndexer/frontend/index.html photoIndexer/frontend/src/main.jsx photoIndexer/frontend/src/App.jsx
git commit -m "chore: scaffold Vite + React frontend"
```

(Note: `package-lock.json` and `node_modules/` are handled by npm; `node_modules/` is already git-ignored from Task 1.)

---

## Task 13: Frontend — Review Queue UI

**Files:**
- Modify: `photoIndexer/frontend/src/App.jsx`
- Create: `photoIndexer/frontend/src/FaceCluster.jsx`

- [ ] **Step 1: Implement `FaceCluster.jsx`**

Create `photoIndexer/frontend/src/FaceCluster.jsx`:

```jsx
import { useState } from 'react'

export default function FaceCluster({ cluster, onResolved }) {
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submitLabel = async () => {
    if (!name.trim()) return
    setSubmitting(true)
    await fetch(`/api/review-queue/${cluster.cluster_id}/label`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim() }),
    })
    setSubmitting(false)
    onResolved(cluster.cluster_id)
  }

  const submitIgnore = async () => {
    setSubmitting(true)
    await fetch(`/api/review-queue/${cluster.cluster_id}/ignore`, { method: 'POST' })
    setSubmitting(false)
    onResolved(cluster.cluster_id)
  }

  return (
    <div style={{ border: '1px solid #ccc', padding: '1rem', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        {cluster.crop_urls.map((url) => (
          <img key={url} src={url} alt="face" width={80} height={80} />
        ))}
      </div>
      <p>{cluster.source_files.length} photo(s)</p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Person's name"
        disabled={submitting}
      />
      <button onClick={submitLabel} disabled={submitting || !name.trim()}>
        Save
      </button>
      <button onClick={submitIgnore} disabled={submitting}>
        Not a person
      </button>
    </div>
  )
}
```

- [ ] **Step 2: Implement `App.jsx` to fetch and render the queue**

Replace `photoIndexer/frontend/src/App.jsx`:

```jsx
import { useEffect, useState } from 'react'
import FaceCluster from './FaceCluster.jsx'

export default function App() {
  const [clusters, setClusters] = useState([])
  const [loading, setLoading] = useState(true)

  const loadQueue = () => {
    setLoading(true)
    fetch('/api/review-queue')
      .then((res) => res.json())
      .then((data) => setClusters(data.clusters))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    loadQueue()
  }, [])

  const handleResolved = (clusterId) => {
    setClusters((prev) => prev.filter((c) => c.cluster_id !== clusterId))
  }

  if (loading) {
    return <p>Loading review queue...</p>
  }

  return (
    <div style={{ maxWidth: 600, margin: '2rem auto', fontFamily: 'sans-serif' }}>
      <h1>Photo Indexer — Face Review</h1>
      {clusters.length === 0 ? (
        <p>No faces pending review.</p>
      ) : (
        clusters.map((cluster) => (
          <FaceCluster key={cluster.cluster_id} cluster={cluster} onResolved={handleResolved} />
        ))
      )}
    </div>
  )
}
```

- [ ] **Step 3: Build and verify**

Run: `cd photoIndexer/frontend && npm run build`
Expected: build succeeds with no errors

- [ ] **Step 4: Commit**

```bash
git add photoIndexer/frontend/src/App.jsx photoIndexer/frontend/src/FaceCluster.jsx
git commit -m "feat: build face review queue UI in React"
```

---

## Task 14: End-to-End Verification

**Files:** none (manual verification only)

- [ ] **Step 1: Run the full backend test suite**

Run: `python -m pytest photoIndexer/tests -v`
Expected: all tests pass (approx. 41 tests across storage, scanner, face_pipeline, review, cli, app)

- [ ] **Step 2: Build the frontend into the backend's static folder**

Run: `cd photoIndexer/frontend && npm run build`
Expected: `photoIndexer/backend/static_dist/index.html` and JS bundle exist

- [ ] **Step 3: Create a small real test folder with a couple of photos**

Use any 2-3 real JPEGs you have (e.g. copy a few from your desktop photo folder into a scratch test directory) — this step uses real DeepFace inference, so pick a folder outside of `photoIndexer/` to scan, e.g. `C:\Users\User\Desktop\photo-indexer-test`.

- [ ] **Step 4: Run a real scan**

Run (from `photoIndexer/`): `python -m backend.cli scan "C:\Users\User\Desktop\photo-indexer-test"`
Expected: completes without error; `photoIndexer/data/index.jsonl` now has one line per photo, and `photoIndexer/data/review_queue.json` has clusters if any faces were found (first run — gallery starts empty, so every face is unmatched)

- [ ] **Step 5: Start the Flask app and review faces in the browser**

Run (from `photoIndexer/`): `python -m backend.app`
Expected: server starts on `http://localhost:5000`

Open `http://localhost:5000` in a browser. Confirm:
- Pending face clusters render with crop thumbnails
- Typing a name and clicking "Save" removes that cluster from the list
- Clicking "Not a person" removes a cluster without requiring a name
- Re-running the scan command a second time on the same folder with no changes reports nothing new to process (verify by checking `photoIndexer/data/index.jsonl` timestamps are unchanged, or add a temporary print statement to confirm the skip path is hit)

- [ ] **Step 6: Confirm original files were never modified**

Run: check the modified timestamps of the original photos in your test folder before and after scanning — they should be identical to their state before the scan. This confirms the non-destructive requirement from the spec.

(No commit for this task — it's verification only.)

---

## Task 15: Documentation

**Files:**
- Create: `photoIndexer/CLAUDE.md`
- Modify: `e:\Projects\claudeCodeProjects\CLAUDE.md`

- [ ] **Step 1: Create `photoIndexer/CLAUDE.md`**

Create `photoIndexer/CLAUDE.md`:

```markdown
# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A local, non-destructive photo/video metadata indexer with face recognition. Scans a folder tree, extracts creation date and GPS (photos) or duration/resolution (videos), and identifies people via DeepFace against a growing named gallery. Faces it can't confidently match are queued for human review through a small React + Flask web UI. Output is `data/index.jsonl` — a plain-text, LLM-readable metadata file (one JSON object per media file) meant to be pointed at directly when asking an LLM to search the library.

## Setup

**Prerequisites:**
- Python 3.10+
- Node.js (for building the frontend)
- `ffprobe` (part of ffmpeg) on PATH — used for video metadata

```bat
pip install -r requirements.txt
cd frontend && npm install && npm run build && cd ..
```

## Running

**Scan a folder:**
```bat
python -m backend.cli scan "C:\path\to\photos"
```
Skips files already indexed with unchanged size/mtime. Safe to re-run periodically as new photos are added.

**Review unknown faces:**
```bat
python -m backend.app
```
Opens at `http://localhost:5000`. Shows clustered unknown faces; labeling one face labels every photo in that cluster and adds the face to the gallery for future auto-matching.

## Architecture

```
backend/
  scanner.py         file discovery, EXIF/GPS extraction, ffprobe video metadata, change detection
  face_pipeline.py   DeepFace embeddings, gallery matching, unknown-face clustering, crop extraction
  storage.py          read/write index.jsonl, gallery.json, review_queue.json
  review.py            applies human label/ignore decisions to index + gallery
  cli.py               `scan` command orchestration
  app.py               Flask API + serves the built React app
frontend/              React (Vite) source; builds to backend/static_dist/
data/                   git-ignored: index.jsonl, gallery.json, review_queue.json, face_crops/
```

**Key design decisions:**
- Original media files are only ever opened read-only — never modified, moved, or renamed
- `index.jsonl` is intentionally plain JSON Lines (not a database) so an LLM can be pointed at it directly
- Matching threshold and clustering threshold both use DeepFace's published Facenet512 + cosine-distance value (0.30), defined as constants in `face_pipeline.py`
- Re-scans are incremental: a file is only reprocessed if its size or mtime differs from what's recorded in `index.jsonl`

Full design rationale: `docs/superpowers/specs/2026-07-03-photo-indexer-design.md`
```

- [ ] **Step 2: Add a bullet for this tool to the root `CLAUDE.md`**

In `e:\Projects\claudeCodeProjects\CLAUDE.md`, find this section:

```markdown
- `folderMapper/` — single-script CLI that recursively scans a directory and writes a Markdown report (directory tree + files sorted by creation date).
- `youtube2mp3/` — Flask web app ("GadTube") for searching YouTube and downloading videos as MP3. Has its own [CLAUDE.md](youtube2mp3/CLAUDE.md) — read that before working in it.
```

Replace it with:

```markdown
- `folderMapper/` — single-script CLI that recursively scans a directory and writes a Markdown report (directory tree + files sorted by creation date).
- `youtube2mp3/` — Flask web app ("GadTube") for searching YouTube and downloading videos as MP3. Has its own [CLAUDE.md](youtube2mp3/CLAUDE.md) — read that before working in it.
- `photoIndexer/` — local photo/video metadata indexer with face recognition (DeepFace) and a React + Flask review UI for unknown faces. Has its own [CLAUDE.md](photoIndexer/CLAUDE.md) — read that before working in it.
```

- [ ] **Step 3: Commit**

```bash
git add photoIndexer/CLAUDE.md CLAUDE.md
git commit -m "docs: document photoIndexer setup and architecture"
```

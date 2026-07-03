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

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

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A workspace of small, independent utilities (Python and Node). There is no shared build system, dependency file, or root-level app — each subfolder is its own standalone tool with its own setup. Treat them as separate projects that happen to share a repo.

- `folderMapper/` — single-script CLI that recursively scans a directory and writes a Markdown report (directory tree + files sorted by creation date).
- `youtube2mp3/` — Flask web app ("GadTube") for searching YouTube and downloading videos as MP3. Has its own [CLAUDE.md](youtube2mp3/CLAUDE.md) — read that before working in it.
- `busTimes/` — Node/Express + Leaflet site for live Israeli bus arrivals. Has its own [AGENTS.md](busTimes/AGENTS.md) — read that before working in it.

## folderMapper

No dependencies beyond the Python 3 standard library.

```bat
python folderMapper/folder_mapper.py <folder> [--output-dir DIR] [--exclude DIR ...] [--quiet]
```

Output is written to `folder_map_<timestamp>.md` (in the scanned folder, or `--output-dir` if given). The script excludes its own output file from the scan automatically; directory names passed via `--exclude` are skipped entirely (not walked).

## youtube2mp3

See [youtube2mp3/CLAUDE.md](youtube2mp3/CLAUDE.md) for setup, routes, and architecture. In short: Flask backend + vanilla JS frontend, shells out to `yt-dlp` for search and MP3 conversion, no API key required.

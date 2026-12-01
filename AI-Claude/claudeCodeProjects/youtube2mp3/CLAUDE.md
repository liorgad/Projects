# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

GadTube — a local YouTube-like web app. Python/Flask backend, vanilla HTML/CSS/JS frontend. Lets users search YouTube videos, play them via the embedded YouTube IFrame player, and download any video as an MP3.

## Setup

**Prerequisites:**
- Python 3.8+
- [ffmpeg](https://ffmpeg.org/download.html) on PATH (required by yt-dlp for MP3 conversion)
- No API key needed — search uses `yt-dlp` directly

```bat
pip install -r requirements.txt
```

## Running

```bat
python app.py
```

Opens at `http://localhost:5000`.

## Architecture

```
app.py                  Flask backend (3 routes)
templates/index.html    Single-page UI
static/style.css        YouTube dark-theme styles
static/app.js           Search, player, download logic
downloads/              MP3 files cached here (git-ignored)
.env                    YOUTUBE_API_KEY (git-ignored)
```

**Backend routes:**
- `GET /` — serves the SPA
- `GET /api/search?q=` — runs `yt-dlp ytsearch24:<q>` and normalizes the result (no API key needed)
- `GET /api/download?video_id=&title=` — runs `yt-dlp -x --audio-format mp3`, caches result in `downloads/{video_id}.mp3`, streams it back

**Frontend flow:**
- Search → calls `/api/search` → renders card grid
- Click card → loads YouTube IFrame player (native YT controls) → shows Download MP3 button
- Download → calls `/api/download` (may take ~30–60s) → browser saves the file

**Key design decisions:**
- The YouTube IFrame API is loaded without SRI (intentional — YouTube rotates its content; SRI can't be pinned)
- All API/server data is set via `textContent` or `.src`/`.href` — never via `innerHTML` — to prevent XSS
- Downloaded MP3s are cached by video ID so repeat downloads are instant

# GadTube Windows Service Install Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Package GadTube as an installable Windows application: a shared background service (all local Windows accounts, auto-start at boot, auto-restart on crash), configurable port via `config.ini`, daily rotating activity logs, a branded desktop shortcut, and a clean full-wipe uninstaller.

**Architecture:** Three small new Python modules (`config.py`, `paths.py`, `activity_log.py`) get wired into the existing `app.py`, replacing the Flask dev server with `waitress` and switching `downloads/`/log storage to `C:\ProgramData\GadTube\` when running as a frozen exe (dev mode is unaffected). `PyInstaller` freezes the app into `GadTube.exe`; bundled `ffmpeg.exe` and a standalone `yt-dlp.exe` ship alongside it (both currently invoked via bare command names that won't resolve once there's no Python on the target machine). `Inno Setup` packages everything, registers the exe as a Windows Service via `NSSM`, and drops a desktop `.url` shortcut using a freshly generated icon.

**Tech Stack:** Python 3.13, Flask, waitress, yt-dlp, PyInstaller, Inno Setup, NSSM, Pillow (icon generation only), pytest.

**Spec:** `docs/superpowers/specs/2026-07-24-windows-service-install-design.md`

---

## File Structure

```
config.py                    NEW - port config loading
paths.py                     NEW - data dir / bundled-binary / resource path resolution
activity_log.py              NEW - daily rotating action+outcome logger
conftest.py                  NEW - empty, lets pytest resolve root-level imports
config.ini                   NEW - default port config, ships as installer template too
build/__init__.py            NEW - empty, makes build/ importable in tests
build/create_icon.py         NEW - generates static/gadtube.ico (Pillow, run once)
static/gadtube.ico            NEW - generated icon (binary, committed like any asset)
app.py                        MODIFY - wire config/paths/activity_log, waitress, bundled bin paths
templates/index.html          MODIFY - favicon link
requirements.txt              MODIFY - add waitress
requirements-build.txt        NEW - pyinstaller, pillow (build-time only, not runtime deps)
GadTube.spec                  NEW - PyInstaller spec
installer/gadtube.iss         NEW - Inno Setup script
.gitignore                    MODIFY - logs/, build/dist output dirs, installer/vendor/

tests/test_config.py          NEW
tests/test_paths.py           NEW
tests/test_activity_log.py    NEW
tests/test_create_icon.py     NEW
tests/test_app.py             NEW
```

---

### Task 1: Prerequisites and vendor binaries

**Files:**
- Modify: `.gitignore`
- Create: `installer/vendor/` (directory, git-ignored — holds downloaded binaries, not committed)

No TDD here — this is one-time environment setup, not application code.

- [ ] **Step 1: Install build tools**

Run (from an elevated/Admin PowerShell):
```powershell
pip install pyinstaller pillow
winget install --id JRSoftware.InnoSetup -e
choco install nssm -y
```
Expected: all three succeed. Verify with:
```powershell
pyinstaller --version
iscc /? 
where nssm
```
Each should print version/usage info without "not found" errors. (`iscc.exe` is typically installed to `C:\Program Files (x86)\Inno Setup 6\`; add it to `PATH` if `iscc` isn't recognized directly.)

- [ ] **Step 2: Download vendor binaries**

Create the vendor folder and download the standalone `yt-dlp.exe` and NSSM into it:
```powershell
mkdir installer\vendor
Invoke-WebRequest -Uri "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile "installer\vendor\yt-dlp.exe"
```
For `ffmpeg.exe`: download a Windows "essentials" build from the official ffmpeg.org download page (Windows builds are linked from https://ffmpeg.org/download.html#build-windows), extract it, and copy `bin\ffmpeg.exe` into `installer\vendor\ffmpeg.exe`.

For `nssm.exe`: after `choco install nssm`, copy the installed binary into the vendor folder so Inno Setup has a single consistent source directory:
```powershell
Copy-Item "C:\ProgramData\chocolatey\lib\nssm\tools\nssm.exe" "installer\vendor\nssm.exe"
```
Expected: `installer\vendor\` contains exactly `ffmpeg.exe`, `yt-dlp.exe`, `nssm.exe`.

- [ ] **Step 3: Update `.gitignore`**

The icon-generation script lives in a `tools/` package (not `build/`), so it never collides with PyInstaller's own `build/`-style working directory — which we point at `pyinstaller_build/` explicitly in Task 7 to keep that separation unambiguous.

```
.env
downloads/
__pycache__/
*.pyc
.venv/
venv/
logs/
dist/
dist_installer/
installer/vendor/
pyinstaller_build/
```

- [ ] **Step 4: Commit**

```bash
git add .gitignore
git commit -m "chore: ignore build/install output dirs and vendor binaries"
```

---

### Task 2: Config loading module

**Files:**
- Create: `conftest.py`
- Create: `config.py`
- Test: `tests/test_config.py`

- [ ] **Step 1: Create empty root conftest.py so pytest resolves root-level imports**

```python
```
(Empty file — its presence makes pytest add the repo root to `sys.path`.)

- [ ] **Step 2: Write the failing tests**

`tests/test_config.py`:
```python
import textwrap

from config import DEFAULT_PORT, load_port


def test_load_port_missing_file_returns_default(tmp_path):
    missing = tmp_path / "does_not_exist.ini"
    assert load_port(str(missing)) == DEFAULT_PORT


def test_load_port_valid_file_returns_configured_port(tmp_path):
    config_file = tmp_path / "config.ini"
    config_file.write_text(textwrap.dedent("""\
        [server]
        port = 8080
        """))
    assert load_port(str(config_file)) == 8080


def test_load_port_missing_key_returns_default(tmp_path):
    config_file = tmp_path / "config.ini"
    config_file.write_text("[server]\n")
    assert load_port(str(config_file)) == DEFAULT_PORT


def test_load_port_missing_section_returns_default(tmp_path):
    config_file = tmp_path / "config.ini"
    config_file.write_text("[other]\nkey = value\n")
    assert load_port(str(config_file)) == DEFAULT_PORT


def test_load_port_non_integer_value_returns_default(tmp_path):
    config_file = tmp_path / "config.ini"
    config_file.write_text(textwrap.dedent("""\
        [server]
        port = not-a-number
        """))
    assert load_port(str(config_file)) == DEFAULT_PORT
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pytest tests/test_config.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'config'`

- [ ] **Step 4: Write the implementation**

`config.py`:
```python
import configparser

DEFAULT_PORT = 5000


def load_port(config_path):
    """Read [server] port from an INI file, falling back to DEFAULT_PORT
    if the file, section, key are missing, or the value isn't an integer."""
    parser = configparser.ConfigParser()
    read_files = parser.read(config_path)
    if not read_files:
        return DEFAULT_PORT
    try:
        return parser.getint('server', 'port')
    except (configparser.NoSectionError, configparser.NoOptionError, ValueError):
        return DEFAULT_PORT
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pytest tests/test_config.py -v`
Expected: 5 passed

- [ ] **Step 6: Commit**

```bash
git add conftest.py config.py tests/test_config.py
git commit -m "feat: add config.ini port loading"
```

---

### Task 3: Data directory and resource path resolution module

**Files:**
- Create: `paths.py`
- Test: `tests/test_paths.py`

- [ ] **Step 1: Write the failing tests**

`tests/test_paths.py`:
```python
import sys

import paths


def test_get_data_dir_dev_mode_uses_module_directory(monkeypatch, tmp_path):
    monkeypatch.delattr(sys, 'frozen', raising=False)
    monkeypatch.setattr(paths, '__file__', str(tmp_path / 'paths.py'))

    result = paths.get_data_dir()

    assert result == tmp_path


def test_get_data_dir_frozen_mode_uses_programdata(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    monkeypatch.setenv('PROGRAMDATA', str(tmp_path))

    result = paths.get_data_dir()

    assert result == tmp_path / 'GadTube'
    assert result.exists()


def test_get_bin_path_dev_mode_returns_bare_name(monkeypatch):
    monkeypatch.delattr(sys, 'frozen', raising=False)

    assert paths.get_bin_path('ffmpeg') == 'ffmpeg'


def test_get_bin_path_frozen_mode_returns_sibling_exe(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    fake_exe = tmp_path / 'GadTube.exe'
    monkeypatch.setattr(sys, 'executable', str(fake_exe))

    assert paths.get_bin_path('ffmpeg') == str(tmp_path / 'ffmpeg.exe')


def test_resource_path_dev_mode_resolves_relative_to_module(monkeypatch, tmp_path):
    monkeypatch.delattr(sys, 'frozen', raising=False)
    monkeypatch.setattr(paths, '__file__', str(tmp_path / 'paths.py'))

    assert paths.resource_path('templates') == str(tmp_path / 'templates')


def test_resource_path_frozen_mode_resolves_relative_to_meipass(monkeypatch, tmp_path):
    monkeypatch.setattr(sys, 'frozen', True, raising=False)
    monkeypatch.setattr(sys, '_MEIPASS', str(tmp_path), raising=False)

    assert paths.resource_path('templates') == str(tmp_path / 'templates')
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pytest tests/test_paths.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'paths'`

- [ ] **Step 3: Write the implementation**

`paths.py`:
```python
import os
import sys
from pathlib import Path

APP_NAME = 'GadTube'


def is_frozen():
    return getattr(sys, 'frozen', False)


def get_data_dir():
    """Root directory for downloads/ and logs/.

    Installed (frozen) mode uses the shared ProgramData location, since the
    app runs as a single service for every Windows account. Dev mode keeps
    using the folder this file lives in, so `python app.py` needs no setup.
    """
    if is_frozen():
        base = Path(os.environ.get('PROGRAMDATA', r'C:\ProgramData')) / APP_NAME
    else:
        base = Path(__file__).resolve().parent
    base.mkdir(parents=True, exist_ok=True)
    return base


def get_bin_path(name):
    """Resolve the path to an external tool (ffmpeg, yt-dlp).

    Installed mode: the tool ships as a sibling file next to the frozen exe,
    since a target machine has no Python and nothing on PATH for us to find.
    Dev mode: fall back to the bare command name, assumed to be on PATH.
    """
    if is_frozen():
        exe_dir = Path(sys.executable).resolve().parent
        return str(exe_dir / f'{name}.exe')
    return name


def resource_path(relative_path):
    """Resolve a path to bundled resources (templates/, static/).

    PyInstaller extracts data files to a temp dir at runtime, exposed via
    sys._MEIPASS. Dev mode just resolves relative to this file's directory.
    """
    if is_frozen():
        base = Path(getattr(sys, '_MEIPASS'))
    else:
        base = Path(__file__).resolve().parent
    return str(base / relative_path)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_paths.py -v`
Expected: 6 passed

- [ ] **Step 5: Commit**

```bash
git add paths.py tests/test_paths.py
git commit -m "feat: add data dir / bundled binary / resource path resolution"
```

---

### Task 4: Activity logging module

**Files:**
- Create: `activity_log.py`
- Test: `tests/test_activity_log.py`

- [ ] **Step 1: Write the failing tests**

`tests/test_activity_log.py`:
```python
import activity_log


def test_setup_logger_creates_log_directory(tmp_path):
    log_dir = tmp_path / 'logs'

    activity_log.setup_logger(str(log_dir))

    assert log_dir.exists()


def test_log_search_success_writes_expected_line(tmp_path):
    logger = activity_log.setup_logger(str(tmp_path))

    activity_log.log_search(logger, 'lofi beats', result_count=24)
    for handler in logger.handlers:
        handler.flush()

    contents = (tmp_path / 'gadtube.log').read_text()
    assert 'search   | q="lofi beats" | 24 results' in contents


def test_log_search_error_writes_expected_line(tmp_path):
    logger = activity_log.setup_logger(str(tmp_path))

    activity_log.log_search(logger, 'bad query', error='Search timed out')
    for handler in logger.handlers:
        handler.flush()

    contents = (tmp_path / 'gadtube.log').read_text()
    assert 'search   | q="bad query" | error: Search timed out' in contents


def test_log_download_success_writes_expected_line(tmp_path):
    logger = activity_log.setup_logger(str(tmp_path))

    activity_log.log_download(logger, 'dQw4w9WgXcQ', 'Rick Astley')
    for handler in logger.handlers:
        handler.flush()

    contents = (tmp_path / 'gadtube.log').read_text()
    assert 'download | video_id=dQw4w9WgXcQ title="Rick Astley" | ok' in contents


def test_log_download_error_writes_expected_line(tmp_path):
    logger = activity_log.setup_logger(str(tmp_path))

    activity_log.log_download(logger, 'xxxxxxxxxxx', 'Some Title', error='yt-dlp failed')
    for handler in logger.handlers:
        handler.flush()

    contents = (tmp_path / 'gadtube.log').read_text()
    assert 'download | video_id=xxxxxxxxxxx title="Some Title" | error: yt-dlp failed' in contents


def test_setup_logger_uses_thirty_day_retention(tmp_path):
    logger = activity_log.setup_logger(str(tmp_path))

    handler = logger.handlers[0]
    assert handler.backupCount == 30
    assert handler.when.upper() == 'MIDNIGHT'
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pytest tests/test_activity_log.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'activity_log'`

- [ ] **Step 3: Write the implementation**

`activity_log.py`:
```python
import logging
from logging.handlers import TimedRotatingFileHandler
from pathlib import Path

LOGGER_NAME = 'gadtube.activity'


def setup_logger(log_dir):
    """Configure and return the activity logger: one line per search/download,
    rotating at midnight, keeping 30 days of history."""
    log_dir = Path(log_dir)
    log_dir.mkdir(parents=True, exist_ok=True)

    logger = logging.getLogger(LOGGER_NAME)
    logger.setLevel(logging.INFO)
    logger.handlers.clear()
    logger.propagate = False

    handler = TimedRotatingFileHandler(
        filename=str(log_dir / 'gadtube.log'),
        when='midnight',
        backupCount=30,
        encoding='utf-8',
    )
    handler.suffix = '%Y-%m-%d'
    handler.setFormatter(logging.Formatter('%(asctime)s | %(message)s', datefmt='%Y-%m-%d %H:%M:%S'))
    logger.addHandler(handler)
    return logger


def log_search(logger, query, result_count=None, error=None):
    if error is not None:
        detail = f'q="{query}" | error: {error}'
    else:
        detail = f'q="{query}" | {result_count} results'
    logger.info('%-8s | %s', 'search', detail)


def log_download(logger, video_id, title, error=None):
    if error is not None:
        detail = f'video_id={video_id} title="{title}" | error: {error}'
    else:
        detail = f'video_id={video_id} title="{title}" | ok'
    logger.info('%-8s | %s', 'download', detail)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest tests/test_activity_log.py -v`
Expected: 6 passed

- [ ] **Step 5: Commit**

```bash
git add activity_log.py tests/test_activity_log.py
git commit -m "feat: add daily rotating activity logger"
```

---

### Task 5: Icon generation

**Files:**
- Create: `tools/__init__.py`
- Create: `tools/create_icon.py`
- Test: `tests/test_create_icon.py`

- [ ] **Step 1: Create empty package marker**

`tools/__init__.py`:
```python
```

- [ ] **Step 2: Write the failing test**

`tests/test_create_icon.py`:
```python
from PIL import IcoImagePlugin

from tools import create_icon


def test_main_generates_multi_size_ico(tmp_path, monkeypatch):
    output_path = tmp_path / 'gadtube.ico'
    monkeypatch.setattr(create_icon, 'OUTPUT_PATH', output_path)

    create_icon.main()

    assert output_path.exists()
    with open(output_path, 'rb') as f:
        ico_file = IcoImagePlugin.IcoFile(f)
        sizes = ico_file.sizes()
        assert (256, 256) in sizes
        assert (16, 16) in sizes
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pytest tests/test_create_icon.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'tools'`

- [ ] **Step 4: Write the implementation**

`tools/create_icon.py`:
```python
"""One-off script: generates static/gadtube.ico from scratch (no source
image to convert). Re-run manually (`python -m tools.create_icon`) whenever
the design changes; the output is committed to the repo like any other
static asset, and reused both as the Windows shortcut icon and the browser
favicon."""
from pathlib import Path

from PIL import Image, ImageDraw

BACKGROUND = (15, 15, 20)
ACCENT = (255, 0, 51)
NOTE = (255, 255, 255)

OUTPUT_PATH = Path(__file__).resolve().parent.parent / 'static' / 'gadtube.ico'
SIZES = [16, 24, 32, 48, 64, 128, 256]


def draw_icon(size):
    image = Image.new('RGBA', (size, size), BACKGROUND + (255,))
    draw = ImageDraw.Draw(image)

    margin = size * 0.22
    triangle = [
        (margin, margin),
        (margin, size - margin),
        (size * 0.55, size / 2),
    ]
    draw.polygon(triangle, fill=ACCENT + (255,))

    note_head_r = size * 0.10
    note_cx, note_cy = size * 0.72, size * 0.68
    draw.ellipse(
        [note_cx - note_head_r, note_cy - note_head_r, note_cx + note_head_r, note_cy + note_head_r],
        fill=NOTE + (255,),
    )
    stem_width = max(1, round(size * 0.045))
    draw.rectangle(
        [note_cx + note_head_r - stem_width, size * 0.20, note_cx + note_head_r, note_cy],
        fill=NOTE + (255,),
    )

    return image


def main():
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    base = draw_icon(256)
    base.save(OUTPUT_PATH, format='ICO', sizes=[(s, s) for s in SIZES])
    print(f'Wrote {OUTPUT_PATH}')


if __name__ == '__main__':
    main()
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pytest tests/test_create_icon.py -v`
Expected: 1 passed

- [ ] **Step 6: Generate the real icon file**

Run: `python -m tools.create_icon`
Expected: `Wrote .../static/gadtube.ico`, and `static/gadtube.ico` now exists in the repo.

- [ ] **Step 7: Commit**

```bash
git add tools/__init__.py tools/create_icon.py tests/test_create_icon.py static/gadtube.ico
git commit -m "feat: generate GadTube icon"
```

---

### Task 6: Wire config/paths/activity_log into app.py

**Files:**
- Modify: `app.py`
- Modify: `templates/index.html:1-8`
- Modify: `requirements.txt`
- Create: `requirements-build.txt`
- Create: `config.ini`
- Test: `tests/test_app.py`

- [ ] **Step 1: Add default config.ini**

`config.ini`:
```ini
[server]
port = 5000
```

- [ ] **Step 2: Add waitress to runtime requirements, split out build-only deps**

`requirements.txt`:
```
flask>=3.0.0
python-dotenv>=1.0.0
yt-dlp>=2024.1.1
waitress>=3.0.0
```

`requirements-build.txt` (new file):
```
pyinstaller>=6.0.0
pillow>=10.0.0
```

- [ ] **Step 3: Add favicon link to templates/index.html**

In `templates/index.html`, change:
```html
    <title>GadTube</title>
    <link rel="stylesheet" href="/static/style.css">
```
to:
```html
    <title>GadTube</title>
    <link rel="icon" type="image/x-icon" href="/static/gadtube.ico">
    <link rel="stylesheet" href="/static/style.css">
```

- [ ] **Step 4: Write the failing tests for app.py wiring**

`tests/test_app.py`:
```python
import json
from unittest.mock import MagicMock

import pytest

import app as app_module


@pytest.fixture
def client():
    app_module.app.testing = True
    return app_module.app.test_client()


def test_search_logs_result_count_on_success(client, monkeypatch):
    fake_result = MagicMock(
        returncode=0,
        stdout=json.dumps({
            'id': 'dQw4w9WgXcQ',
            'title': 'Never Gonna Give You Up',
            'channel': 'Rick Astley',
        }) + '\n',
        stderr='',
    )
    monkeypatch.setattr(app_module.subprocess, 'run', lambda *a, **k: fake_result)
    log_spy = MagicMock()
    monkeypatch.setattr(app_module.activity_log, 'log_search', log_spy)

    response = client.get('/api/search?q=never+gonna')

    assert response.status_code == 200
    assert len(response.get_json()['items']) == 1
    log_spy.assert_called_once_with(app_module.LOGGER, 'never gonna', result_count=1)


def test_search_logs_error_when_yt_dlp_missing(client, monkeypatch):
    def raise_not_found(*args, **kwargs):
        raise FileNotFoundError()

    monkeypatch.setattr(app_module.subprocess, 'run', raise_not_found)
    log_spy = MagicMock()
    monkeypatch.setattr(app_module.activity_log, 'log_search', log_spy)

    response = client.get('/api/search?q=test')

    assert response.status_code == 500
    log_spy.assert_called_once()
    assert log_spy.call_args.kwargs['error'].startswith('yt-dlp not found')


def test_download_logs_ok_on_cached_file(client, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, 'DOWNLOADS_DIR', str(tmp_path))
    (tmp_path / 'dQw4w9WgXcQ.mp3').write_bytes(b'fake mp3 data')
    log_spy = MagicMock()
    monkeypatch.setattr(app_module.activity_log, 'log_download', log_spy)

    response = client.get('/api/download?video_id=dQw4w9WgXcQ&title=Test')

    assert response.status_code == 200
    log_spy.assert_called_once_with(app_module.LOGGER, 'dQw4w9WgXcQ', 'Test')


def test_download_logs_error_on_yt_dlp_failure(client, monkeypatch, tmp_path):
    monkeypatch.setattr(app_module, 'DOWNLOADS_DIR', str(tmp_path))
    fake_result = MagicMock(returncode=1, stderr='yt-dlp exploded')
    monkeypatch.setattr(app_module.subprocess, 'run', lambda *a, **k: fake_result)
    log_spy = MagicMock()
    monkeypatch.setattr(app_module.activity_log, 'log_download', log_spy)

    response = client.get('/api/download?video_id=dQw4w9WgXcQ&title=Test')

    assert response.status_code == 500
    log_spy.assert_called_once_with(app_module.LOGGER, 'dQw4w9WgXcQ', 'Test', error='yt-dlp exploded')


def test_index_page_includes_favicon_link(client):
    response = client.get('/')

    assert b'gadtube.ico' in response.data
```

- [ ] **Step 5: Run tests to verify they fail**

Run: `pytest tests/test_app.py -v`
Expected: FAIL — `app_module.activity_log` / `app_module.LOGGER` don't exist yet (AttributeError), or search/download tests fail because logging calls aren't wired in.

- [ ] **Step 6: Rewrite app.py**

Replace the full contents of `app.py`:
```python
import json
import os
import re
import subprocess

from flask import Flask, request, jsonify, render_template, send_file
from waitress import serve

import activity_log
import config
import paths

YOUTUBE_ID_RE = re.compile(r'^[A-Za-z0-9_-]{11}$')

app = Flask(
    __name__,
    template_folder=paths.resource_path('templates'),
    static_folder=paths.resource_path('static'),
)

DATA_DIR = paths.get_data_dir()
DOWNLOADS_DIR = os.path.join(DATA_DIR, 'downloads')
os.makedirs(DOWNLOADS_DIR, exist_ok=True)

LOGGER = activity_log.setup_logger(os.path.join(DATA_DIR, 'logs'))

FFMPEG_PATH = paths.get_bin_path('ffmpeg')
YTDLP_PATH = paths.get_bin_path('yt-dlp')


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/api/search')
def search():
    q = request.args.get('q', '').strip()
    if not q:
        return jsonify({'items': []})

    cmd = [
        YTDLP_PATH,
        f'ytsearch24:{q}',
        '--dump-json',
        '--no-download',
        '--flat-playlist',
        '--no-warnings',
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=30)
        if result.returncode != 0 and not result.stdout.strip():
            error = result.stderr or 'Search failed'
            activity_log.log_search(LOGGER, q, error=error)
            return jsonify({'error': error}), 500
    except subprocess.TimeoutExpired:
        activity_log.log_search(LOGGER, q, error='Search timed out')
        return jsonify({'error': 'Search timed out'}), 500
    except FileNotFoundError:
        error = 'yt-dlp not found. Run: pip install yt-dlp'
        activity_log.log_search(LOGGER, q, error=error)
        return jsonify({'error': error}), 500

    items = []
    for line in result.stdout.splitlines():
        if not line.strip():
            continue
        try:
            entry = json.loads(line)
        except json.JSONDecodeError:
            continue

        video_id = entry.get('id', '')
        if not video_id or not YOUTUBE_ID_RE.match(video_id):
            continue

        thumbnail = entry.get('thumbnail') or f'https://i.ytimg.com/vi/{video_id}/mqdefault.jpg'

        items.append({
            'id': {'videoId': video_id},
            'snippet': {
                'title': entry.get('title', ''),
                'channelTitle': entry.get('channel') or entry.get('uploader', ''),
                'description': entry.get('description', ''),
                'thumbnails': {'medium': {'url': thumbnail}},
            },
        })

    activity_log.log_search(LOGGER, q, result_count=len(items))
    return jsonify({'items': items})


@app.route('/api/download')
def download():
    video_id = request.args.get('video_id', '').strip()
    title = request.args.get('title', video_id).strip()

    if not video_id or not YOUTUBE_ID_RE.match(video_id):
        return jsonify({'error': 'invalid video_id'}), 400

    output_path = os.path.join(DOWNLOADS_DIR, f'{video_id}.mp3')

    real_downloads = os.path.realpath(DOWNLOADS_DIR)
    real_output = os.path.realpath(output_path)
    if not real_output.startswith(real_downloads + os.sep):
        return jsonify({'error': 'invalid path'}), 400

    if not os.path.exists(output_path):
        url = f'https://www.youtube.com/watch?v={video_id}'
        cmd = [
            YTDLP_PATH,
            '-x',
            '--audio-format', 'mp3',
            '--audio-quality', '0',
            '--ffmpeg-location', FFMPEG_PATH,
            '-o', os.path.join(DOWNLOADS_DIR, '%(id)s.%(ext)s'),
            '--no-playlist',
            url,
        ]
        try:
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
            if result.returncode != 0:
                error = result.stderr or 'yt-dlp failed'
                activity_log.log_download(LOGGER, video_id, title, error=error)
                return jsonify({'error': error}), 500
        except subprocess.TimeoutExpired:
            activity_log.log_download(LOGGER, video_id, title, error='Download timed out after 5 minutes')
            return jsonify({'error': 'Download timed out after 5 minutes'}), 500
        except FileNotFoundError:
            error = 'yt-dlp not found. Run: pip install yt-dlp'
            activity_log.log_download(LOGGER, video_id, title, error=error)
            return jsonify({'error': error}), 500

    if not os.path.exists(output_path):
        activity_log.log_download(LOGGER, video_id, title, error='File not found after download')
        return jsonify({'error': 'File not found after download'}), 500

    activity_log.log_download(LOGGER, video_id, title)

    safe_title = ''.join(c for c in title if c.isalnum() or c in ' -_').strip() or video_id
    return send_file(
        output_path,
        as_attachment=True,
        download_name=f'{safe_title}.mp3',
        mimetype='audio/mpeg',
    )


if __name__ == '__main__':
    port = config.load_port(os.path.join(DATA_DIR, 'config.ini'))
    print(f'GadTube running at http://localhost:{port}')
    serve(app, host='127.0.0.1', port=port)
```

- [ ] **Step 7: Run tests to verify they pass**

Run: `pytest tests/test_app.py -v`
Expected: 5 passed

- [ ] **Step 8: Run the full test suite**

Run: `pytest -v`
Expected: all tests across `tests/test_config.py`, `tests/test_paths.py`, `tests/test_activity_log.py`, `tests/test_create_icon.py`, `tests/test_app.py` pass.

- [ ] **Step 9: Manual dev-mode smoke test**

Run: `python app.py`
Expected console output: `GadTube running at http://localhost:5000`
Open `http://localhost:5000` in a browser, run a search, confirm results render and the browser tab shows the new favicon. Check `logs/gadtube.log` (created next to `app.py` in dev mode) contains a `search` line. Stop the server with Ctrl+C.

- [ ] **Step 10: Commit**

```bash
git add app.py templates/index.html requirements.txt requirements-build.txt config.ini tests/test_app.py
git commit -m "feat: wire config/paths/activity logging into app.py, swap to waitress"
```

---

### Task 7: PyInstaller packaging

**Files:**
- Create: `GadTube.spec`

No automated test — build tooling is verified by manually running the frozen exe (see spec's accepted testing limitations).

- [ ] **Step 1: Write the PyInstaller spec**

`GadTube.spec`:
```python
# Build with: pyinstaller GadTube.spec --workpath pyinstaller_build --distpath dist
block_cipher = None

a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=[],
    datas=[
        ('templates', 'templates'),
        ('static', 'static'),
    ],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name='GadTube',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    icon='static/gadtube.ico',
)
```

- [ ] **Step 2: Build the executable**

Run:
```powershell
pyinstaller GadTube.spec --workpath pyinstaller_build --distpath dist
```
Expected: `dist\GadTube.exe` is created, no errors in the console output.

- [ ] **Step 3: Manual smoke test of the frozen exe**

Copy `installer\vendor\ffmpeg.exe` and `installer\vendor\yt-dlp.exe` next to `dist\GadTube.exe` (this mirrors what the installer will do in Task 8), then run:
```powershell
copy installer\vendor\ffmpeg.exe dist\ffmpeg.exe
copy installer\vendor\yt-dlp.exe dist\yt-dlp.exe
dist\GadTube.exe
```
Expected: no console window (it's `console=False`), but `http://localhost:5000` becomes reachable in a browser — confirm search and download both work end-to-end from the frozen exe. Stop it via Task Manager (there's no console to Ctrl+C).

- [ ] **Step 4: Commit**

```bash
git add GadTube.spec
git commit -m "build: add PyInstaller spec for GadTube.exe"
```

---

### Task 8: Inno Setup installer

**Files:**
- Create: `installer/gadtube.iss`

No automated test — verified via the manual install/uninstall checklist in Task 9.

- [ ] **Step 1: Write the Inno Setup script**

`installer/gadtube.iss`:
```ini
#define AppName "GadTube"
#define AppExeName "GadTube.exe"

[Setup]
AppName={#AppName}
AppVersion=1.0
DefaultDirName={autopf}\{#AppName}
DefaultGroupName={#AppName}
DisableProgramGroupPage=yes
OutputBaseFilename=GadTubeSetup
OutputDir=..\dist_installer
Compression=lzma
SolidCompression=yes
PrivilegesRequired=admin
ArchitecturesInstallIn64BitMode=x64

[Files]
Source: "..\dist\GadTube.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "vendor\ffmpeg.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "vendor\yt-dlp.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "vendor\nssm.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\static\gadtube.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\config.ini"; DestDir: "{commonappdata}\{#AppName}"; Flags: onlyifdoesntexist

[Run]
Filename: "{app}\nssm.exe"; Parameters: "install {#AppName} ""{app}\{#AppExeName}"""; Flags: runhidden
Filename: "{app}\nssm.exe"; Parameters: "set {#AppName} Start SERVICE_AUTO_START"; Flags: runhidden
Filename: "{app}\nssm.exe"; Parameters: "start {#AppName}"; Flags: runhidden

[UninstallRun]
Filename: "{app}\nssm.exe"; Parameters: "stop {#AppName}"; Flags: runhidden; RunOnceId: "StopService"
Filename: "{app}\nssm.exe"; Parameters: "remove {#AppName} confirm"; Flags: runhidden; RunOnceId: "RemoveService"

[UninstallDelete]
Type: filesandordirs; Name: "{commonappdata}\{#AppName}"
Type: files; Name: "{userdesktop}\{#AppName}.url"

[Code]
procedure CreateDesktopShortcut();
var
  ShortcutPath: string;
  IniPath: string;
  Port: string;
begin
  IniPath := ExpandConstant('{commonappdata}\{#AppName}\config.ini');
  Port := GetIniString('server', 'port', '5000', IniPath);
  ShortcutPath := ExpandConstant('{userdesktop}\{#AppName}.url');
  SaveStringToFile(ShortcutPath,
    '[InternetShortcut]' + #13#10 +
    'URL=http://localhost:' + Port + #13#10 +
    'IconFile=' + ExpandConstant('{app}\gadtube.ico') + #13#10 +
    'IconIndex=0' + #13#10,
    False);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    CreateDesktopShortcut();
end;
```

- [ ] **Step 2: Build the installer**

Run (from repo root, with `iscc` on PATH):
```powershell
iscc installer\gadtube.iss
```
Expected: `dist_installer\GadTubeSetup.exe` is created, no compile errors.

- [ ] **Step 3: Commit**

```bash
git add installer/gadtube.iss
git commit -m "build: add Inno Setup installer script"
```

---

### Task 9: Manual install/uninstall verification checklist

**Files:** none — this is a verification pass, no code changes.

- [ ] **Step 1: Install on a clean or test Windows account**

Run `dist_installer\GadTubeSetup.exe` as Administrator. Confirm it completes without errors.

- [ ] **Step 2: Verify the service**

Open `services.msc`, find "GadTube", confirm:
- Status: Running
- Startup Type: Automatic

- [ ] **Step 3: Verify the app works**

Open `http://localhost:5000` in a browser (or whatever port `C:\ProgramData\GadTube\config.ini` specifies). Confirm the favicon shows the new icon, run a search, download an MP3, confirm the browser saves it to `C:\Users\<you>\Downloads`.

- [ ] **Step 4: Verify the desktop shortcut**

Confirm `GadTube.url` appears on the Desktop of the account that ran the installer, shows the GadTube icon, and opens `http://localhost:<port>` in the default browser.

- [ ] **Step 5: Verify logging**

Check `C:\ProgramData\GadTube\logs\gadtube.log` contains a line for the search and a line for the download from Step 3.

- [ ] **Step 6: Verify multi-account access**

Log in as a second Windows account on the same PC (or fast-user-switch), open `http://localhost:<port>`, confirm the app works there too (proving it's genuinely shared, not per-user).

- [ ] **Step 7: Reboot test**

Restart the PC. After it boots (before logging in, if testable), confirm the "GadTube" service shows Running in `services.msc` without anyone having launched anything manually.

- [ ] **Step 8: Uninstall**

From "Installed Apps" / "Add or Remove Programs", uninstall GadTube. Confirm:
- The service no longer appears in `services.msc`
- `C:\Program Files\GadTube\` is gone
- `C:\ProgramData\GadTube\` is gone (config, logs, cache — full wipe)
- The desktop shortcut is gone

- [ ] **Step 9: Commit the verification result**

If all steps pass, no code changes are needed — just note completion. If any step fails, file it as a bug against the relevant task above and fix before considering the feature done.

---

## Self-Review Notes

- **Spec coverage:** every section of `docs/superpowers/specs/2026-07-24-windows-service-install-design.md` maps to a task above — config port (Task 2/6), waitress swap (Task 6), data dir resolution (Task 3/6), activity logging (Task 4/6), icon+favicon (Task 5/6), ffmpeg+yt-dlp bundling (Task 1/3/6 — a gap identified and resolved during planning, since the original spec only bundled ffmpeg), build pipeline (Task 7/8), full-wipe uninstall (Task 8), desktop shortcut (Task 8), manual verification (Task 9).
- **Naming consistency:** `get_data_dir`, `get_bin_path`, `resource_path` (paths.py) and `setup_logger`, `log_search`, `log_download` (activity_log.py) are used identically in their definitions (Tasks 3/4) and in the app.py wiring (Task 6).
- **Known limitation carried over from spec, unchanged:** no per-Windows-user identity in logs; desktop shortcut port is fixed at install time; shortcut is current-user only.

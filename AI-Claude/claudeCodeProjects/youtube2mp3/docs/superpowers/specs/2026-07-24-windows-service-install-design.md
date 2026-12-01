# GadTube Windows Service Install — Design Spec

**Date:** 2026-07-24
**Status:** Approved, ready for implementation planning

## Goal

Package GadTube (currently a `python app.py` script you run manually) as an installable Windows application that:
- Runs as a shared background service, available to every Windows user account on the local PC
- Auto-starts at boot, before anyone logs in
- Restarts automatically if it crashes
- Logs every search and download for activity monitoring
- Is configurable (port) without editing code
- Provides a desktop shortcut with a GadTube icon for easy access
- Can be cleanly uninstalled, leaving nothing behind

This is a single-machine, personal/small-household tool — not a multi-machine or internet-facing deployment. No authentication or per-user identity exists today, and adding it is out of scope.

## Current State

- `app.py`: Flask app, 3 routes (`/`, `/api/search`, `/api/download`), run via `app.run(debug=True, port=5000)`
- `requirements.txt`: flask, python-dotenv, yt-dlp
- Downloads cached in `downloads/` next to `app.py`
- No config file, no logging beyond Flask's default console output, no packaging/install mechanism, no icon/branding

## Architecture

### Install layout

```
C:\Program Files\GadTube\
    GadTube.exe        PyInstaller-frozen app (waitress WSGI server, not Flask's dev server)
    ffmpeg.exe          Bundled; passed to yt-dlp via --ffmpeg-location
    nssm.exe            Service wrapper utility; used at install/uninstall time only
    gadtube.ico         App icon (multi-res: 16/32/48/256px), also used as browser favicon
    unins000.exe        Inno Setup-generated uninstaller

C:\ProgramData\GadTube\
    config.ini          [server] port = 5000
    downloads\          Server-side MP3 cache (repeat-download speedup only — NOT the user-facing download)
    logs\
        2026-07-24.log
        2026-07-23.log
        ...              Daily rotating, 30-day retention
```

`C:\Users\<installing-user>\Desktop\GadTube.url` — Internet Shortcut to `http://localhost:<port>`, current user only.

### Service model

- NSSM registers `GadTube.exe` as a Windows Service named `GadTube`, `Start=SERVICE_AUTO_START` (boots before login), restarts automatically on crash.
- Binds to `127.0.0.1:<port from config.ini>` — localhost only, no LAN/internet exposure. One shared process; every Windows account on the PC reaches it via `http://localhost:<port>` in their own browser.
- The actual downloaded MP3 file (the one the user ends up with) is saved by the **browser's** own download mechanism to that Windows account's own `C:\Users\<user>\Downloads` — no server-side involvement, this is standard browser behavior and requires no code change.

## Components

### 1. Config file (`config.ini`)

Plain INI, created by the installer at `C:\ProgramData\GadTube\config.ini`:
```ini
[server]
port = 5000
```
`app.py` reads this via `configparser` at startup. Missing file or missing key falls back to port 5000. Changing the port requires editing this file and restarting the service (`nssm restart GadTube` or via `services.msc`) — no live reload.

### 2. WSGI server swap

Replace `app.run(debug=True, port=5000)` with `waitress.serve(app, host='127.0.0.1', port=port)`. Flask's development server is single-threaded, includes an auto-reloader and an interactive debugger (security risk), and isn't intended to run unattended as a service. Waitress is a small pure-Python production WSGI server with no native-code dependencies, which keeps PyInstaller freezing simple.

Add `waitress` to `requirements.txt`.

### 3. Data directory resolution

Both in "installed" mode (frozen exe, running as the `GadTube` service) and in "dev" mode (running `python app.py` directly from the repo), the app needs to know where to put downloads/logs:
- If running as a frozen PyInstaller exe (`sys.frozen` is `True`) **or** the environment variable `GADTUBE_DATA_DIR` is unset in a way that indicates installed mode: use `C:\ProgramData\GadTube\`
- Otherwise (plain `python app.py` for local development): keep using `./downloads` and `./logs` next to `app.py`, so the existing dev workflow in `CLAUDE.md` (`pip install -r requirements.txt`, `python app.py`) still works unchanged.

### 4. Activity logging (`activity_log.py`, new file)

Wraps `logging.handlers.TimedRotatingFileHandler`, rotating at midnight, `backupCount=30` (30 days retention), writing to the resolved logs directory (see above).

Logs record **action + outcome**, not per-Windows-user identity — the shared service has no reliable way to know which OS account is behind a given `127.0.0.1` request without an auth layer, which is out of scope. This is a known, accepted limitation.

Two call sites in `app.py`:

- `/api/search`: on success, `search | q="<query>" | <N> results`; on failure, `search | q="<query>" | error: <reason>`
- `/api/download`: on success, `download | video_id=<id> title="<title>" | ok`; on failure, `download | video_id=<id> title="<title>" | error: <reason>`

Example log lines:
```
2026-07-24 14:03:11 | search   | q="lofi beats" | 24 results
2026-07-24 14:04:02 | download | video_id=dQw4w9WgXcQ title="Rick Astley" | ok
2026-07-24 14:05:40 | download | video_id=xxxxxxxxxxx title="..." | error: yt-dlp failed
```

### 5. Icon and desktop shortcut

- New `gadtube.ico`, designed fresh (no existing brand/logo to match): a play-button/musical-note motif using the app's existing dark YouTube-style theme colors from `static/style.css`. Multi-resolution (16, 32, 48, 256px).
- Reused as the browser favicon: `<link rel="icon" href="...">` added to `templates/index.html`.
- Installer's Inno Setup `[Code]` section writes a `.url` Internet Shortcut to `{userdesktop}\GadTube.url` (current user only — whoever ran the installer, not all accounts):
  ```ini
  [InternetShortcut]
  URL=http://localhost:5000
  IconFile=C:\Program Files\GadTube\gadtube.ico
  IconIndex=0
  ```
- The port baked into the shortcut is whatever `config.ini` held **at install time**. If the port is changed later by editing `config.ini`, the shortcut is not automatically updated — accepted limitation, no sync mechanism (YAGNI for a single-machine personal tool).

### 6. Build/install pipeline

1. **PyInstaller** spec file freezes `app.py` (+ waitress, yt-dlp, flask, `activity_log.py`) into a single `GadTube.exe`. No Python installation required on the target machine.
2. **Inno Setup** script packages `GadTube.exe`, `ffmpeg.exe`, `nssm.exe`, `gadtube.ico`, and a default `config.ini` into a single `GadTubeSetup.exe`. On install (`[Run]` section, requires Admin):
   - `nssm.exe install GadTube "C:\Program Files\GadTube\GadTube.exe"`
   - `nssm.exe set GadTube Start SERVICE_AUTO_START`
   - `nssm.exe start GadTube`
   - `[Code]` section writes the desktop `.url` shortcut
3. **Uninstall** (`unins000.exe`, listed in Windows' "Installed Apps"):
   - `nssm.exe stop GadTube`
   - `nssm.exe remove GadTube confirm`
   - Delete `C:\Program Files\GadTube\` entirely
   - Delete `C:\ProgramData\GadTube\` entirely (config, logs, cache — full wipe, no leftovers)
   - Delete `{userdesktop}\GadTube.url`

## Code changes to existing files

- **`app.py`**:
  - Replace `app.run(debug=True, port=5000)` with reading `config.ini` and calling `waitress.serve(...)`
  - Add data-directory resolution logic (installed vs. dev mode)
  - Import and call `activity_log` functions in `/api/search` and `/api/download`
- **`requirements.txt`**: add `waitress`
- **`templates/index.html`**: add favicon `<link>` tag
- **New files**: `activity_log.py`, `config.ini` (default template), `gadtube.ico`, PyInstaller `.spec` file, Inno Setup `.iss` script

## Error handling

- Missing/corrupt `config.ini`: fall back to port 5000, log a warning to the activity log at startup (not fatal)
- Missing `ffmpeg.exe` at the expected bundled path: existing `yt-dlp` failure path in `/api/download` already surfaces an error to the frontend; installer bundling ffmpeg makes this a non-issue in the installed case
- Service crash: NSSM's built-in restart-on-failure handles this; no custom code needed
- Log directory not writable (unexpected permissions issue): fall back to no-op logging rather than crashing the app — activity logging is for monitoring, not a functional dependency of search/download

## Testing approach

- **Unit-level (works without Windows/installer):** `activity_log.py` functions tested directly — verify log lines are formatted correctly and rotation config is set up right. Config-loading function tested with missing file, missing key, valid file.
- **Dev-mode smoke test:** run `python app.py` locally as before, confirm it still starts on port 5000 by default, search/download still work, and log lines appear in `./logs/`.
- **Installed-mode manual verification (requires a Windows test machine/VM):** run the built installer, confirm the service appears in `services.msc` as "GadTube" set to Automatic, confirm `http://localhost:5000` works from a browser, confirm the desktop shortcut appears and opens the app with the correct icon, confirm logs appear under `C:\ProgramData\GadTube\logs\`, confirm uninstall removes everything. This part isn't automatable in CI and is a manual checklist in the implementation plan.

## Known limitations (accepted, out of scope)

- No per-Windows-user attribution in logs (shared service, no auth layer)
- Desktop shortcut's port is fixed at install time, not synced with later `config.ini` edits
- Desktop shortcut is current-user only, not all Windows accounts (even though the service itself is shared)

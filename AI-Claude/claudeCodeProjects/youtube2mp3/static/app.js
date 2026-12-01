// Resolves once the YouTube IFrame API is ready
let ytReadyResolve;
const ytReady = new Promise(resolve => { ytReadyResolve = resolve; });

// Called automatically by the YouTube IFrame API script
function onYouTubeIframeAPIReady() {
    ytReadyResolve();
}

let player = null;
let currentVideo = null;
const videoDataMap = new Map();

// ── Navigation ──────────────────────────────────────────────────

function goHome() {
    showView('view-search');
    if (player && typeof player.pauseVideo === 'function') {
        player.pauseVideo();
    }
}

function showView(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
}

// ── Search ───────────────────────────────────────────────────────

document.getElementById('search-form').addEventListener('submit', async e => {
    e.preventDefault();
    const q = document.getElementById('search-input').value.trim();
    if (!q) return;
    await runSearch(q);
});

async function runSearch(q) {
    const placeholder = document.getElementById('search-placeholder');
    placeholder.style.display = 'none';
    showGridMessage('Searching…');
    showView('view-search');

    try {
        const resp = await fetch(`/api/search?q=${encodeURIComponent(q)}`);
        const data = await resp.json();

        if (data.error) {
            showGridMessage(data.error, true);
            return;
        }

        renderResults(data.items || []);
    } catch (err) {
        showGridMessage(`Search failed: ${err.message}`, true);
    }
}

function showGridMessage(text, isError = false) {
    const grid = document.getElementById('results-grid');
    grid.innerHTML = '';
    const p = document.createElement('p');
    p.className = isError ? 'grid-message error' : 'grid-message';
    p.textContent = text;  // textContent — never innerHTML for external data
    grid.appendChild(p);
}

function renderResults(items) {
    const grid = document.getElementById('results-grid');
    videoDataMap.clear();
    grid.innerHTML = '';

    if (!items.length) {
        showGridMessage('No results found.');
        return;
    }

    items.forEach(item => {
        const id = item.id && item.id.videoId;
        if (!id) return;

        videoDataMap.set(id, item.snippet);

        const thumb =
            item.snippet.thumbnails.medium?.url ||
            item.snippet.thumbnails.default?.url ||
            '';

        const card = document.createElement('div');
        card.className = 'video-card';
        card.setAttribute('role', 'button');
        card.setAttribute('tabindex', '0');
        card.dataset.videoId = id;

        // Static structure only — no external data in innerHTML
        card.innerHTML = `
            <div class="thumbnail-wrapper">
                <img alt="" loading="lazy">
            </div>
            <div class="video-card-info">
                <div class="video-card-title"></div>
                <div class="video-card-channel"></div>
            </div>
        `;

        // Set all external/API data via safe DOM properties
        card.querySelector('img').src = thumb;
        card.querySelector('.video-card-title').textContent = item.snippet.title;
        card.querySelector('.video-card-channel').textContent = item.snippet.channelTitle;

        const activate = () => playVideo(id);
        card.addEventListener('click', activate);
        card.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') activate();
        });

        grid.appendChild(card);
    });
}

// ── Player ───────────────────────────────────────────────────────

async function playVideo(videoId) {
    const snippet = videoDataMap.get(videoId);
    if (!snippet) return;

    currentVideo = { id: videoId, snippet };

    // Set all video metadata via textContent — never innerHTML
    document.getElementById('video-title').textContent = snippet.title;
    document.getElementById('video-channel').textContent = snippet.channelTitle;
    document.getElementById('video-description').textContent = snippet.description || '';
    document.getElementById('video-description').classList.remove('expanded');
    resetDownloadUI();

    showView('view-player');

    await ytReady;

    if (player && typeof player.loadVideoById === 'function') {
        player.loadVideoById(videoId);
    } else {
        player = new YT.Player('youtube-player', {
            videoId,
            playerVars: {
                autoplay: 1,
                playsinline: 1,
                rel: 0,
            },
            events: {
                onReady: e => e.target.playVideo(),
            },
        });
    }
}

document.getElementById('video-description').addEventListener('click', function () {
    this.classList.toggle('expanded');
});

// ── Download ─────────────────────────────────────────────────────

async function downloadMp3() {
    if (!currentVideo) return;

    const btn = document.getElementById('download-btn');
    const status = document.getElementById('download-status');

    btn.disabled = true;
    // Static HTML only — spinner + label text
    btn.innerHTML = '<span class="spinner"></span>';
    btn.appendChild(document.createTextNode(' Downloading…'));
    status.textContent = 'This may take a minute…';
    status.className = 'download-status';

    try {
        const titleParam = encodeURIComponent(currentVideo.snippet.title);
        const url = `/api/download?video_id=${currentVideo.id}&title=${titleParam}`;

        const resp = await fetch(url, {
            signal: AbortSignal.timeout(300_000),
        });

        if (!resp.ok) {
            const data = await resp.json().catch(() => ({ error: `HTTP ${resp.status}` }));
            throw new Error(data.error || `HTTP ${resp.status}`);
        }

        const blob = await resp.blob();
        const objectUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = objectUrl;
        a.download = `${currentVideo.snippet.title}.mp3`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(objectUrl);

        status.textContent = 'Downloaded!';
        status.className = 'download-status success';
    } catch (err) {
        // err.message is safe — set via textContent
        status.textContent = `Error: ${err.message}`;
        status.className = 'download-status error';
    } finally {
        resetDownloadBtn();
    }
}

function resetDownloadBtn() {
    const btn = document.getElementById('download-btn');
    btn.disabled = false;
    // Static SVG icon + static text — no external data
    btn.innerHTML = `
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
            <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/>
        </svg>
    `;
    btn.appendChild(document.createTextNode('Download MP3'));
}

function resetDownloadUI() {
    document.getElementById('download-status').textContent = '';
    document.getElementById('download-status').className = 'download-status';
    resetDownloadBtn();
}

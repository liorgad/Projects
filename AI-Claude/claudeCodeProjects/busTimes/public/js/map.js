import { stopsInBounds } from './api.js';
import { escapeHtml } from './dom.js';

const L = window.L;
const MIN_STOP_ZOOM = 15;
const TEL_AVIV = [32.0853, 34.7818];

export function createMap(el, { onStopClick, onHint }) {
  const map = L.map(el, { zoomControl: false }).setView(TEL_AVIV, 13);
  L.control.zoom({ position: 'bottomleft' }).addTo(map);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  const stopsLayer = L.layerGroup().addTo(map);
  const busesLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);
  let selected = null;
  let stopsRequest = 0;

  // bindTooltip treats a string as HTML; a text node is always safe.
  const tip = (text) => Object.assign(document.createElement('span'), { textContent: text });

  const stopMarker = (s, style) =>
    L.circleMarker([s.lat, s.lon], { radius: 7, weight: 2, color: '#0b6bcb', fillColor: '#fff', fillOpacity: 1, ...style })
      .on('click', () => onStopClick(String(s.code)))
      .bindTooltip(tip(s.name), { direction: 'top' });

  async function refreshStops() {
    if (map.getZoom() < MIN_STOP_ZOOM) {
      stopsLayer.clearLayers();
      onHint('התקרבו למפה כדי לראות תחנות');
      return;
    }
    onHint('');
    const ticket = ++stopsRequest;
    try {
      const stops = await stopsInBounds(map.getBounds());
      if (ticket !== stopsRequest) return; // a newer pan/zoom superseded this one
      stopsLayer.clearLayers();
      for (const s of stops) stopMarker(s).addTo(stopsLayer);
    } catch {
      onHint('לא הצלחנו לטעון תחנות');
    }
  }
  map.on('moveend', refreshStops);

  return {
    map,
    refreshStops,
    focus(lat, lon, zoom = 17) { map.setView([lat, lon], zoom); },

    // Frame the stop and its buses together, leaving room for the top bar and the bottom sheet.
    fitTo(points) {
      if (!points.length) return;
      map.fitBounds(L.latLngBounds(points), { paddingTopLeft: [40, 130], paddingBottomRight: [40, 330], maxZoom: 17 });
    },

    markSelected(stop) {
      if (selected) selected.remove();
      selected = stop
        ? L.circleMarker([stop.lat, stop.lon], { radius: 11, weight: 3, color: '#0a8f4d', fillOpacity: 0 }).addTo(map)
        : null;
    },

    // vehicles: [{vehicleRef, line, lat, lon, seenIso}]. `stale` greys out fallback (delayed) positions.
    showBuses(vehicles, { stale = false, pickedRef = null } = {}) {
      busesLayer.clearLayers();
      for (const v of vehicles) {
        // A position older than 2 minutes must not look fresh, live feed or not.
        const ageSec = Math.max(0, Math.round((Date.now() - new Date(v.seenIso)) / 1000));
        const old = stale || ageSec > 120;
        const cls = `bus-icon${old ? ' stale' : ''}${v.vehicleRef === pickedRef ? ' picked' : ''}`;
        const marker = L.marker([v.lat, v.lon], {
          icon: L.divIcon({ className: '', html: `<div class="${cls}">${escapeHtml(v.line ?? '🚌')}</div>`, iconSize: [30, 30] }),
          keyboard: false,
        }).addTo(busesLayer);
        if (old) marker.bindTooltip(tip(`נראה לפני ${Math.max(1, Math.round(ageSec / 60))} דק׳`), { direction: 'top' });
      }
    },

    showRoute(stops, onPick) {
      routeLayer.clearLayers();
      if (!stops.length) return;
      const pts = stops.map((s) => [s.lat, s.lon]);
      L.polyline(pts, { color: '#0b6bcb', weight: 4, opacity: 0.7 }).addTo(routeLayer);
      for (const s of stops) {
        L.circleMarker([s.lat, s.lon], { radius: 6, weight: 2, color: '#0b6bcb', fillColor: '#fff', fillOpacity: 1 })
          .bindTooltip(tip(`${s.seq}. ${s.name}`), { direction: 'top' })
          .on('click', () => onPick(String(s.code)))
          .addTo(routeLayer);
      }
      map.fitBounds(L.latLngBounds(pts), { padding: [40, 40] });
    },
    clearRoute() { routeLayer.clearLayers(); },

    // Resolves true when the device gave a position. Denied or an insecure origin
    // (a phone on the home Wi-Fi over http) resolves false and the caller falls back.
    locate() {
      return new Promise((resolve) => {
        if (!navigator.geolocation) return resolve(false);
        navigator.geolocation.getCurrentPosition(
          (p) => { map.setView([p.coords.latitude, p.coords.longitude], 16); resolve(true); },
          () => resolve(false),
          { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
        );
      });
    },
  };
}

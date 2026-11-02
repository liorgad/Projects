// Line numbers and stop names come from third-party feeds. Leaflet treats the strings
// handed to divIcon `html` as HTML, so anything placed there must be escaped.
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

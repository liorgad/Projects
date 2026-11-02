const minutesUntil = (iso, now) => Math.max(0, Math.round((new Date(iso) - now) / 60000));

// Decides whether a live bus (curlbus) and a scheduled trip (Stride) are the same
// trip, so the board doesn't list one bus twice. The window below is the one thing
// that shapes what the parent sees:
//   - too narrow: delayed buses show twice (once "live", once "scheduled")
//   - too wide: the *next* bus on a frequent line gets swallowed and never shown
//
// liveVisit: { tripId, line, etaIso, ... }   scheduledRow: { tripId, line, timeIso, ... }
const SAME_TRIP_WINDOW_MS = 10 * 60 * 1000;

export function isSameTrip(liveVisit, scheduledRow) {
  if (liveVisit.tripId && liveVisit.tripId === scheduledRow.tripId) return true;
  if (liveVisit.line !== scheduledRow.line) return false;
  return Math.abs(new Date(liveVisit.etaIso) - new Date(scheduledRow.timeIso)) <= SAME_TRIP_WINDOW_MS;
}

export function buildBoard({ stop, live, scheduled, vehicles, now }) {
  const liveRows = live.visits
    .map((v) => ({
      ...v,
      minutes: minutesUntil(v.etaIso, now),
      // A bus that hasn't started has no position and a stale timestamp: no "seen" age.
      seenSecondsAgo: v.lat === null ? null : Math.max(0, Math.round((now - new Date(v.seenIso)) / 1000)),
    }))
    .sort((a, b) => new Date(a.etaIso) - new Date(b.etaIso));

  const scheduledRows = scheduled.rows
    .filter((r) => new Date(r.timeIso) >= now)
    .filter((r) => !live.visits.some((v) => isSameTrip(v, r)))
    .map((r) => ({ ...r, minutes: minutesUntil(r.timeIso, now) }))
    .sort((a, b) => new Date(a.timeIso) - new Date(b.timeIso));

  const busPositions = live.available
    ? live.visits
        .filter((v) => v.lat !== null)
        .map((v) => ({ vehicleRef: v.vehicleRef, tripId: v.tripId, line: v.line, lat: v.lat, lon: v.lon, seenIso: v.seenIso }))
    : vehicles;

  return {
    stop,
    liveAvailable: live.available,
    scheduleAvailable: scheduled.available,
    live: liveRows,
    scheduled: scheduledRows,
    vehicles: busPositions,
    generatedAt: now.toISOString(),
  };
}

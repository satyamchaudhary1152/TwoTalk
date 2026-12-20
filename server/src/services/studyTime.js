function dateParts(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

export function localDateKey(date, timeZone) {
  const parts = dateParts(date, timeZone);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function timeZoneOffsetMs(instant, timeZone) {
  const parts = dateParts(instant, timeZone);
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second)
  );
  return asUtc - (instant.getTime() - instant.getUTCMilliseconds());
}

export function localMidnightToUtc(dateKey, timeZone) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const localMidnightAsUtc = Date.UTC(year, month - 1, day);
  let guess = localMidnightAsUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = localMidnightAsUtc - timeZoneOffsetMs(new Date(guess), timeZone);
    if (next === guess) break;
    guess = next;
  }
  return new Date(guess);
}

function shiftDateKey(dateKey, dayOffset) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + dayOffset));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

export function studyPeriodRanges(now, timeZone) {
  const todayKey = localDateKey(now, timeZone);
  const weekday = new Date(`${todayKey}T00:00:00.000Z`).getUTCDay();
  const daysSinceMonday = (weekday + 6) % 7;
  const monthStartKey = `${todayKey.slice(0, 7)}-01`;
  return {
    today: { start: localMidnightToUtc(todayKey, timeZone), end: now },
    week: { start: localMidnightToUtc(shiftDateKey(todayKey, -daysSinceMonday), timeZone), end: now },
    month: { start: localMidnightToUtc(monthStartKey, timeZone), end: now }
  };
}

function overlapSeconds(startAt, endAt, rangeStart, rangeEnd) {
  const start = Math.max(new Date(startAt).getTime(), rangeStart.getTime());
  const end = Math.min(new Date(endAt).getTime(), rangeEnd.getTime());
  return Math.max(0, Math.floor((end - start) / 1000));
}

export function totalSessionSecondsInRange(sessions, range, now, staleAfterMs) {
  return sessions.reduce((total, session) => {
    let seconds = (session.intervals ?? []).reduce((intervalTotal, interval) => (
      intervalTotal + overlapSeconds(interval.startAt, interval.endAt, range.start, range.end)
    ), 0);
    if (
      session.status === 'active'
      && session.activeIntervalStartedAt
      && session.lastHeartbeatAt
      && now.getTime() - new Date(session.lastHeartbeatAt).getTime() <= staleAfterMs
    ) {
      seconds += overlapSeconds(
        session.activeIntervalStartedAt,
        session.lastHeartbeatAt,
        range.start,
        range.end
      );
    }
    return total + seconds;
  }, 0);
}

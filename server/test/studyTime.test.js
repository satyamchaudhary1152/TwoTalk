import assert from 'node:assert/strict';
import test from 'node:test';
import {
  localDateKey,
  localMidnightToUtc,
  studyPeriodRanges,
  totalSessionSecondsInRange
} from '../src/services/studyTime.js';

test('timezone calculations follow DST boundaries', () => {
  const now = new Date('2026-03-08T16:30:00.000Z');
  const ranges = studyPeriodRanges(now, 'America/New_York');

  assert.equal(localDateKey(now, 'America/New_York'), '2026-03-08');
  assert.equal(localMidnightToUtc('2026-03-08', 'America/New_York').toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(ranges.today.start.toISOString(), '2026-03-08T05:00:00.000Z');
});

test('study totals count only valid, non-overlapping intervals', () => {
  const range = {
    start: new Date('2026-01-01T00:00:00.000Z'),
    end: new Date('2026-01-01T01:00:00.000Z')
  };
  const now = new Date('2026-01-01T00:40:30.000Z');
  const sessions = [{
    status: 'completed',
    intervals: [{
      startAt: new Date('2025-12-31T23:50:00.000Z'),
      endAt: new Date('2026-01-01T00:20:00.000Z')
    }]
  }, {
    status: 'active',
    activeIntervalStartedAt: new Date('2026-01-01T00:30:00.000Z'),
    lastHeartbeatAt: new Date('2026-01-01T00:40:00.000Z')
  }];

  assert.equal(totalSessionSecondsInRange(sessions, range, now, 90_000), 1_800);
});

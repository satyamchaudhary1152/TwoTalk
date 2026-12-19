
import { randomUUID } from 'node:crypto';
import { Session } from '../models/Session.js';

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const LAST_ACTIVE_UPDATE_INTERVAL_MS = 5 * 60 * 1000;

export async function createSession({ userId, userAgent }) {
  const now = new Date();

  return Session.create({
    sessionId: randomUUID(),
    userId,
    userAgent: typeof userAgent === 'string'
      ? userAgent.slice(0, 500)
      : 'Unknown device',
    createdAt: now,
    lastActiveAt: now,
    expiresAt: new Date(now.getTime() + SESSION_DURATION_MS)
  });
}

export async function findActiveSession(sessionId, userId) {
  if (typeof sessionId !== 'string' || !sessionId) return null;

  const now = new Date();

  const session = await Session.findOne({
    sessionId,
    userId,
    revokedAt: null,
    expiresAt: { $gt: now }
  });

  if (!session) return null;

  const lastActiveAt = new Date(session.lastActiveAt).getTime();

  if (now.getTime() - lastActiveAt >= LAST_ACTIVE_UPDATE_INTERVAL_MS) {
    await Session.updateOne(
      {
        _id: session._id,
        revokedAt: null,
        expiresAt: { $gt: now }
      },
      { $set: { lastActiveAt: now } }
    );
    session.lastActiveAt = now;
  }

  return session;
}

export async function revokeSession(sessionId, userId) {
  if (typeof sessionId !== 'string' || !sessionId) return false;

  const result = await Session.updateOne(
    {
      sessionId,
      userId,
      revokedAt: null,
      expiresAt: { $gt: new Date() }
    },
    { $set: { revokedAt: new Date() } }
  );

  return result.modifiedCount === 1;
}

export async function revokeAllOtherSessions(userId, currentSessionId) {
  const now = new Date();

  const sessions = await Session.find({
    userId,
    sessionId: { $ne: currentSessionId },
    revokedAt: null,
    expiresAt: { $gt: now }
  }).select('sessionId');

  const sessionIds = sessions.map((session) => session.sessionId);

  if (!sessionIds.length) return [];

  await Session.updateMany(
    {
      userId,
      sessionId: { $in: sessionIds },
      revokedAt: null,
      expiresAt: { $gt: now }
    },
    { $set: { revokedAt: now } }
  );

  return sessionIds;
}
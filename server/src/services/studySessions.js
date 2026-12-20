import { env } from '../config/env.js';
import { Group } from '../models/Group.js';
import { StudyProfile } from '../models/StudyProfile.js';
import { StudySession } from '../models/StudySession.js';
import { User } from '../models/User.js';
import { emitToUser } from '../sockets/index.js';
import { getEffectivePreferencesForUsers, serializeUserForViewer } from './privacy.js';
import { groupError, groupMemberRole, requireActiveGroup } from './groups.js';
import { studyPeriodRanges, totalSessionSecondsInRange } from './studyTime.js';

const staleAfterMs = env.STUDY_SESSION_STALE_SECONDS * 1000;

function httpError(message, status) {
  return Object.assign(new Error(message), { status });
}

function activeIntervalSeconds(startAt, endAt) {
  if (!startAt || !endAt) return 0;
  return Math.max(0, Math.floor((new Date(endAt).getTime() - new Date(startAt).getTime()) / 1000));
}

function intervalPatch(session, endAt) {
  const startAt = session.activeIntervalStartedAt;
  if (!startAt || endAt <= startAt) return { durationSeconds: 0, interval: null };
  return {
    durationSeconds: activeIntervalSeconds(startAt, endAt),
    interval: { startAt, endAt }
  };
}

export function serializeStudySession(session, now = new Date()) {
  if (!session) return null;
  const activeSeconds = session.status === 'active'
    && session.lastHeartbeatAt
    && now.getTime() - new Date(session.lastHeartbeatAt).getTime() <= staleAfterMs
    ? activeIntervalSeconds(session.activeIntervalStartedAt, session.lastHeartbeatAt)
    : 0;
  return {
    _id: String(session._id),
    groupId: session.groupId ? String(session.groupId) : null,
    topic: session.topic,
    status: session.status,
    startedAt: session.startedAt,
    activeIntervalStartedAt: session.activeIntervalStartedAt,
    endedAt: session.endedAt,
    durationSeconds: session.durationSeconds + activeSeconds,
    lastHeartbeatAt: session.lastHeartbeatAt
  };
}

async function closeActiveInterval(session, endAt, status) {
  if (!session.activeIntervalStartedAt || !session.lastHeartbeatAt) return false;
  const interval = intervalPatch(session, endAt);
  const update = {
    $set: {
      status,
      endedAt: endAt,
      activeIntervalStartedAt: null,
      lastHeartbeatAt: null
    },
    $inc: { durationSeconds: interval.durationSeconds }
  };
  if (interval.interval) update.$push = { intervals: interval.interval };
  const result = await StudySession.updateOne({
    _id: session._id,
    userId: session.userId,
    status: 'active',
    lastHeartbeatAt: session.lastHeartbeatAt
  }, update);
  return result.modifiedCount === 1;
}

async function closeStaleSession(session) {
  return closeActiveInterval(session, session.lastHeartbeatAt, 'stale');
}

export async function closeStaleStudySessions(now = new Date(), userIds = null) {
  const query = {
    status: 'active',
    lastHeartbeatAt: { $lte: new Date(now.getTime() - staleAfterMs) },
    ...(userIds ? { userId: { $in: userIds } } : {})
  };
  const sessions = await StudySession.find(query).limit(200).lean();
  let closedCount = 0;
  for (const session of sessions) {
    if (await closeStaleSession(session)) closedCount += 1;
  }
  return closedCount;
}

export async function startStudySession({ userId, groupId = null, topic = '' }) {
  if (groupId) await requireActiveGroup(groupId, userId);
  const now = new Date();
  try {
    return await StudySession.create({
      userId,
      groupId,
      topic,
      status: 'active',
      startedAt: now,
      activeIntervalStartedAt: now,
      lastHeartbeatAt: now
    });
  } catch (error) {
    if (error?.code === 11000) {
      throw httpError('Finish or pause your current study session before starting another.', 409);
    }
    throw error;
  }
}

export async function heartbeatStudySession(sessionId, userId, now = new Date()) {
  const session = await StudySession.findOne({ _id: sessionId, userId, status: 'active' });
  if (!session) throw httpError('Active study session not found.', 404);
  if (now.getTime() - session.lastHeartbeatAt.getTime() > staleAfterMs) {
    await closeStaleSession(session);
    throw httpError('This study session expired after losing its heartbeat.', 409);
  }
  if (now.getTime() - session.lastHeartbeatAt.getTime() < env.STUDY_SESSION_HEARTBEAT_SECONDS * 750) {
    return session;
  }
  if (session.groupId) {
    try {
      await requireActiveGroup(session.groupId, userId);
    } catch (error) {
      await closeActiveInterval(session, session.lastHeartbeatAt, 'completed');
      throw groupError('You are no longer a member of this study group.', 403);
    }
  }
  const result = await StudySession.updateOne({
    _id: session._id,
    userId,
    status: 'active',
    lastHeartbeatAt: session.lastHeartbeatAt
  }, { $set: { lastHeartbeatAt: now } });
  if (!result.matchedCount) throw httpError('Study session changed. Reload and try again.', 409);
  return StudySession.findById(session._id);
}

export async function pauseStudySession(sessionId, userId, now = new Date()) {
  const session = await StudySession.findOne({ _id: sessionId, userId });
  if (!session || session.status !== 'active') throw httpError('Active study session not found.', 404);
  if (now.getTime() - session.lastHeartbeatAt.getTime() > staleAfterMs) {
    await closeStaleSession(session);
    throw httpError('This study session expired after losing its heartbeat.', 409);
  }
  const interval = intervalPatch(session, now);
  const update = {
    $set: { status: 'paused', activeIntervalStartedAt: null, lastHeartbeatAt: null },
    $inc: { durationSeconds: interval.durationSeconds }
  };
  if (interval.interval) update.$push = { intervals: interval.interval };
  const result = await StudySession.updateOne({
    _id: session._id,
    userId,
    status: 'active',
    lastHeartbeatAt: session.lastHeartbeatAt
  }, update);
  if (!result.modifiedCount) throw httpError('Study session changed. Reload and try again.', 409);
  return StudySession.findById(session._id);
}

export async function resumeStudySession(sessionId, userId, now = new Date()) {
  const paused = await StudySession.findOne({ _id: sessionId, userId, status: 'paused' });
  if (!paused) throw httpError('Paused study session not found.', 404);
  if (paused.groupId) await requireActiveGroup(paused.groupId, userId);
  try {
    const result = await StudySession.findOneAndUpdate({
      _id: sessionId,
      userId,
      status: 'paused'
    }, {
      $set: {
        status: 'active',
        activeIntervalStartedAt: now,
        lastHeartbeatAt: now,
        endedAt: null
      }
    }, { new: true, runValidators: true });
    if (!result) throw httpError('Study session changed. Reload and try again.', 409);
    return result;
  } catch (error) {
    if (error?.code === 11000) {
      throw httpError('Pause your current study session before resuming another.', 409);
    }
    throw error;
  }
}

export async function stopStudySession(sessionId, userId, now = new Date()) {
  const session = await StudySession.findOne({ _id: sessionId, userId });
  if (!session || !['active', 'paused'].includes(session.status)) {
    throw httpError('Study session not found.', 404);
  }
  if (session.status === 'active' && now.getTime() - session.lastHeartbeatAt.getTime() > staleAfterMs) {
    await closeStaleSession(session);
    throw httpError('This study session expired after losing its heartbeat.', 409);
  }
  const interval = session.status === 'active' ? intervalPatch(session, now) : { durationSeconds: 0, interval: null };
  const update = {
    $set: {
      status: 'completed',
      endedAt: now,
      activeIntervalStartedAt: null,
      lastHeartbeatAt: null
    },
    $inc: { durationSeconds: interval.durationSeconds }
  };
  if (interval.interval) update.$push = { intervals: interval.interval };
  const result = await StudySession.updateOne({
    _id: session._id,
    userId,
    status: session.status,
    ...(session.status === 'active' ? { lastHeartbeatAt: session.lastHeartbeatAt } : {})
  }, update);
  if (!result.modifiedCount) throw httpError('Study session changed. Reload and try again.', 409);
  return StudySession.findById(session._id);
}

export async function getEffectiveStudyProfile(userId) {
  const profile = await StudyProfile.findOne({ userId }).lean();
  return {
    userId: String(userId),
    timeZone: profile?.timeZone ?? 'UTC',
    dailyGoalMinutes: profile?.dailyGoalMinutes ?? 240,
    activityVisibility: profile?.activityVisibility ?? 'group_members'
  };
}

async function findSessionsForUsers(userIds, groupId, rangeStart, rangeEnd) {
  const query = {
    userId: { $in: userIds },
    startedAt: { $lt: rangeEnd },
    $or: [
      { intervals: { $elemMatch: { startAt: { $lt: rangeEnd }, endAt: { $gt: rangeStart } } } },
      { status: 'active', activeIntervalStartedAt: { $lt: rangeEnd } }
    ]
  };
  query.groupId = groupId ?? null;
  return StudySession.find(query).lean();
}

function rangesForProfile(now, profile) {
  return studyPeriodRanges(now, profile.timeZone);
}

export async function getPersonalStudyDashboard(userId, now = new Date()) {
  await closeStaleStudySessions(now, [userId]);
  const profile = await getEffectiveStudyProfile(userId);
  const ranges = rangesForProfile(now, profile);
  const sessions = await findSessionsForUsers([userId], null, ranges.month.start, now);
  const [activeSession, recentSessions] = await Promise.all([
    StudySession.findOne({ userId, status: 'active' }).lean(),
    StudySession.find({ userId }).sort({ startedAt: -1 }).limit(12).lean()
  ]);
  const currentSession = activeSession ?? await StudySession.findOne({ userId, status: 'paused' })
    .sort({ startedAt: -1 })
    .lean();
  return {
    profile,
    totals: {
      todaySeconds: totalSessionSecondsInRange(sessions, ranges.today, now, staleAfterMs),
      weekSeconds: totalSessionSecondsInRange(sessions, ranges.week, now, staleAfterMs),
      monthSeconds: totalSessionSecondsInRange(sessions, ranges.month, now, staleAfterMs)
    },
    currentSession: serializeStudySession(currentSession, now),
    recentSessions: recentSessions.map((session) => serializeStudySession(session, now))
  };
}

export async function getGroupStudyDashboard(groupId, viewerId, now = new Date()) {
  const group = await requireActiveGroup(groupId, viewerId);
  const viewerRole = groupMemberRole(group, viewerId);
  if (group.settings?.studyActivityVisibility === 'hidden') {
    return {
      visibility: 'hidden',
      message: 'Study activity is hidden for this group.',
      weeklyGoalMinutes: group.settings.weeklyStudyGoalMinutes ?? 600
    };
  }
  if (group.settings?.studyActivityVisibility === 'admins' && viewerRole !== 'owner' && viewerRole !== 'admin') {
    throw httpError('Study activity is available to group administrators only.', 403);
  }

  const memberIds = group.members.map((member) => member.userId);
  const [profiles, users] = await Promise.all([
    StudyProfile.find({ userId: { $in: memberIds } }).lean(),
    User.find({ _id: { $in: memberIds } }).select('_id username displayName profilePicture isOnline lastSeen')
  ]);
  const profilesByUser = new Map(profiles.map((profile) => [String(profile.userId), profile]));
  const usersByUser = new Map(users.map((member) => [String(member._id), member]));
  const preferences = await getEffectivePreferencesForUsers(memberIds.map(String));
  const visibleMembers = group.members.filter((member) => {
    const profile = profilesByUser.get(String(member.userId));
    return member.studyActivityVisible !== false && profile?.activityVisibility !== 'private';
  });
  const visibleIds = visibleMembers.map((member) => member.userId);
  const earliestRange = new Date(now.getTime() - 32 * 24 * 60 * 60 * 1000);
  const sessions = visibleIds.length
    ? await findSessionsForUsers(visibleIds, group._id, earliestRange, now)
    : [];
  const memberStats = visibleMembers.map((member) => {
    const memberId = String(member.userId);
    const profile = profilesByUser.get(memberId);
    const user = usersByUser.get(memberId);
    if (!user) return null;
    const timeZone = profile?.timeZone ?? 'UTC';
    const ranges = studyPeriodRanges(now, timeZone);
    const memberSessions = sessions.filter((session) => String(session.userId) === memberId);
    const serializedUser = serializeUserForViewer(user, viewerId, preferences.get(memberId));
    const currentSession = memberSessions.find((session) => (
      session.status === 'active'
      && session.lastHeartbeatAt
      && now.getTime() - new Date(session.lastHeartbeatAt).getTime() <= staleAfterMs
    ));
    return {
      userId: memberId,
      displayName: serializedUser.displayName,
      profilePicture: serializedUser.profilePicture,
      role: member.role,
      todaySeconds: totalSessionSecondsInRange(memberSessions, ranges.today, now, staleAfterMs),
      weekSeconds: totalSessionSecondsInRange(memberSessions, ranges.week, now, staleAfterMs),
      monthSeconds: totalSessionSecondsInRange(memberSessions, ranges.month, now, staleAfterMs),
      isStudying: Boolean(currentSession),
      topic: currentSession?.topic ?? ''
    };
  }).filter(Boolean);

  return {
    visibility: 'members',
    groupId: String(group._id),
    memberCount: group.members.length,
    visibleMemberCount: memberStats.length,
    weeklyGoalMinutes: group.settings.weeklyStudyGoalMinutes ?? 600,
    totals: {
      todaySeconds: memberStats.reduce((total, member) => total + member.todaySeconds, 0),
      weekSeconds: memberStats.reduce((total, member) => total + member.weekSeconds, 0),
      monthSeconds: memberStats.reduce((total, member) => total + member.monthSeconds, 0)
    },
    members: memberStats,
    updatedAt: now
  };
}

export async function broadcastGroupStudyActivity(groupId, userId, isStudying, topic = '') {
  const group = await Group.findOne({ _id: groupId, deletedAt: null });
  if (!group || group.settings?.studyActivityVisibility === 'hidden') return;
  const member = group.members.find((item) => String(item.userId) === String(userId));
  if (!member) return;
  const profile = await getEffectiveStudyProfile(userId);
  const visible = member.studyActivityVisible !== false && profile.activityVisibility === 'group_members';
  const recipients = group.members.filter((candidate) => (
    String(candidate.userId) !== String(userId)
    && (group.settings?.studyActivityVisibility !== 'admins'
      || candidate.role === 'owner'
      || candidate.role === 'admin')
  ));
  const payload = {
    groupId: String(group._id),
    userId: String(userId),
    isStudying: Boolean(isStudying && visible),
    ...(isStudying && visible && topic ? { topic } : {})
  };
  for (const recipient of recipients) emitToUser(recipient.userId, 'group_study_activity_updated', payload);
}

export async function closeGroupStudySessions(groupId, userId = null) {
  const query = { groupId, status: { $in: ['active', 'paused'] } };
  if (userId) query.userId = userId;
  const sessions = await StudySession.find(query).select('_id userId status lastHeartbeatAt activeIntervalStartedAt');
  for (const session of sessions) {
    if (session.status === 'active') {
      await closeActiveInterval(session.toObject(), session.lastHeartbeatAt, 'completed');
    } else {
      await StudySession.updateOne(
        { _id: session._id, userId: session.userId, status: 'paused' },
        { $set: { status: 'completed', endedAt: new Date() } }
      );
    }
  }
}

let workerTimer;
let workerRunning = false;

export async function processStaleStudySessions() {
  if (workerRunning) return;
  workerRunning = true;
  try {
    await closeStaleStudySessions();
  } finally {
    workerRunning = false;
  }
}

export function startStudySessionWorker() {
  if (workerTimer) return;
  const reportWorkerError = (error) => {
    console.error('Study session cleanup failed:', error?.name ?? 'StudySessionError');
  };
  void processStaleStudySessions().catch(reportWorkerError);
  workerTimer = setInterval(() => {
    void processStaleStudySessions().catch(reportWorkerError);
  }, env.STUDY_SESSION_HEARTBEAT_SECONDS * 1000);
  workerTimer.unref?.();
}

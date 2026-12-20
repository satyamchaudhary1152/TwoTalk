import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { StudyProfile } from '../models/StudyProfile.js';
import { StudySession } from '../models/StudySession.js';
import {
  broadcastGroupStudyActivity,
  getEffectiveStudyProfile,
  getPersonalStudyDashboard,
  heartbeatStudySession,
  pauseStudySession,
  resumeStudySession,
  serializeStudySession,
  startStudySession,
  stopStudySession
} from '../services/studySessions.js';

const router = Router();
const objectIdPattern = /^[a-f\d]{24}$/i;
const sessionIdSchema = z.string().regex(objectIdPattern);
const startSchema = z.object({
  groupId: z.string().regex(objectIdPattern).optional(),
  topic: z.string().trim().max(120).optional().default('')
}).strict();
const profileSchema = z.object({
  timeZone: z.string().min(1).max(80).optional(),
  dailyGoalMinutes: z.number().int().min(15).max(1440).optional(),
  activityVisibility: z.enum(['group_members', 'private']).optional()
}).strict().refine((value) => Object.keys(value).length > 0, 'Provide at least one study preference.');

router.use(authenticate);

function isValidTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

router.get('/me', async (req, res, next) => {
  try {
    res.json(await getPersonalStudyDashboard(req.user._id));
  } catch (error) {
    next(error);
  }
});

router.patch('/me', async (req, res, next) => {
  try {
    const input = profileSchema.parse(req.body);
    if (input.timeZone && !isValidTimeZone(input.timeZone)) {
      return res.status(400).json({ error: 'Choose a valid IANA time zone.' });
    }
    const profile = await StudyProfile.findOneAndUpdate(
      { userId: req.user._id },
      {
        $set: input,
        $setOnInsert: { userId: req.user._id }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    if (input.activityVisibility !== undefined) {
      const active = await StudySession.findOne({ userId: req.user._id, status: 'active' }).select('groupId');
      if (active?.groupId) {
        await broadcastGroupStudyActivity(
          active.groupId,
          req.user._id,
          input.activityVisibility !== 'private'
        );
      }
    }
    res.json({
      profile: {
        userId: String(profile.userId),
        timeZone: profile.timeZone,
        dailyGoalMinutes: profile.dailyGoalMinutes,
        activityVisibility: profile.activityVisibility
      }
    });
  } catch (error) {
    next(error);
  }
});

router.get('/sessions', async (req, res, next) => {
  try {
    const sessions = await StudySession.find({ userId: req.user._id })
      .sort({ startedAt: -1 })
      .limit(50)
      .lean();
    res.json({ sessions: sessions.map((session) => serializeStudySession(session)) });
  } catch (error) {
    next(error);
  }
});

router.post('/sessions', async (req, res, next) => {
  try {
    const input = startSchema.parse(req.body);
    const session = await startStudySession({
      userId: req.user._id,
      groupId: input.groupId,
      topic: input.topic
    });
    if (session.groupId) {
      await broadcastGroupStudyActivity(session.groupId, req.user._id, true, session.topic);
    }
    res.status(201).json({ session: serializeStudySession(session) });
  } catch (error) {
    next(error);
  }
});

router.post('/sessions/:sessionId/heartbeat', async (req, res, next) => {
  try {
    const sessionId = sessionIdSchema.parse(req.params.sessionId);
    const session = await heartbeatStudySession(sessionId, req.user._id);
    res.json({ session: serializeStudySession(session) });
  } catch (error) {
    next(error);
  }
});

router.post('/sessions/:sessionId/pause', async (req, res, next) => {
  try {
    const sessionId = sessionIdSchema.parse(req.params.sessionId);
    const session = await pauseStudySession(sessionId, req.user._id);
    if (session.groupId) await broadcastGroupStudyActivity(session.groupId, req.user._id, false);
    res.json({ session: serializeStudySession(session) });
  } catch (error) {
    next(error);
  }
});

router.post('/sessions/:sessionId/resume', async (req, res, next) => {
  try {
    const sessionId = sessionIdSchema.parse(req.params.sessionId);
    const session = await resumeStudySession(sessionId, req.user._id);
    if (session.groupId) {
      await broadcastGroupStudyActivity(session.groupId, req.user._id, true, session.topic);
    }
    res.json({ session: serializeStudySession(session) });
  } catch (error) {
    next(error);
  }
});

router.post('/sessions/:sessionId/stop', async (req, res, next) => {
  try {
    const sessionId = sessionIdSchema.parse(req.params.sessionId);
    const session = await stopStudySession(sessionId, req.user._id);
    if (session.groupId) await broadcastGroupStudyActivity(session.groupId, req.user._id, false);
    res.json({ session: serializeStudySession(session) });
  } catch (error) {
    next(error);
  }
});

export default router;

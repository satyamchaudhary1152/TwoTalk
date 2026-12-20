import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { env } from './config/env.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import contactsRoutes from './routes/contacts.js';
import blockedUsersRoutes from './routes/blockedUsers.js';
import conversationRoutes from './routes/conversations.js';
import messageRoutes from './routes/messages.js';
import uploadRoutes from './routes/uploads.js';
import callRoutes from './routes/calls.js';
import pushRoutes from './routes/push.js';
import preferencesRoutes from './routes/preferences.js';
import syncPlayRoutes from './routes/syncPlay.js';
import appleMusicRoutes from './routes/appleMusic.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { isTrustedOrigin, isUnsafeMethod } from './utils/origins.js';
import sessionsRoutes from './routes/sessions.js';
import storageRoutes from './routes/storage.js';
import supportReportsRoutes from './routes/supportReports.js';
import groupsRoutes from './routes/groups.js';
import studyRoutes from './routes/study.js';

export const app = express();
app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    if (!origin || env.clientOrigins.includes(origin)) return callback(null, true);
    callback(Object.assign(new Error('Origin is not allowed by CORS.'), { status: 403 }));
  },
  credentials: true
}));
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const origin = req.get('Origin');
  if (origin && !isTrustedOrigin(origin)) {
    return res.status(403).json({ error: 'Origin is not allowed.' });
  }
  if (isUnsafeMethod(req.method) && !isTrustedOrigin(origin)) {
    return res.status(403).json({ error: 'A trusted Origin header is required.' });
  }
  next();
});
app.use(express.json({ limit: '32kb' }));
app.use(cookieParser());
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Try again later.' }
});
const uploadLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many uploads. Try again later.' }
});
const userSearchLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many searches. Try again later.' }
});
const appleMusicTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many Apple Music token requests. Try again later.' }
});
const groupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many group requests. Try again later.' }
});
const studyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many study requests. Try again later.' }
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/preferences', preferencesRoutes);
app.use('/api/syncplay', syncPlayRoutes);
app.use('/api/music', appleMusicTokenLimiter, appleMusicRoutes);
app.use('/api/users/search', userSearchLimiter);
app.use('/api/users', userRoutes);
app.use('/api/contacts', contactsRoutes);
app.use('/api/blocked-users', blockedUsersRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/calls', callRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/uploads', uploadLimiter, uploadRoutes);
app.use('/api/auth/sessions', sessionsRoutes);
app.use('/api/storage', storageRoutes);
app.use('/api/support/reports', supportReportsRoutes);
app.use('/api/groups', groupLimiter, groupsRoutes);
app.use('/api/study', studyLimiter, studyRoutes);
app.use(notFound);
app.use(errorHandler);

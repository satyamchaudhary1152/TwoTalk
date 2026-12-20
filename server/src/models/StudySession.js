import mongoose from 'mongoose';

const intervalSchema = new mongoose.Schema({
  startAt: { type: Date, required: true },
  endAt: { type: Date, required: true }
}, { _id: false, strict: 'throw' });

const studySessionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', default: null },
  topic: { type: String, default: '', trim: true, maxlength: 120 },
  status: { type: String, enum: ['active', 'paused', 'completed', 'stale'], required: true },
  startedAt: { type: Date, required: true },
  activeIntervalStartedAt: { type: Date, default: null },
  lastHeartbeatAt: { type: Date, default: null },
  endedAt: { type: Date, default: null },
  durationSeconds: { type: Number, min: 0, default: 0, validate: Number.isInteger },
  intervals: { type: [intervalSchema], default: [] }
}, { timestamps: true, strict: 'throw' });

studySessionSchema.index(
  { userId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_study_session_per_user' }
);
studySessionSchema.index({ userId: 1, startedAt: -1 });
studySessionSchema.index({ groupId: 1, userId: 1, startedAt: -1 });
studySessionSchema.index({ status: 1, lastHeartbeatAt: 1 });

export const StudySession = mongoose.model('StudySession', studySessionSchema);

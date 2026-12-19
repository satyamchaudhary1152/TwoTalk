
import mongoose from 'mongoose';

const sessionSchema = new mongoose.Schema({
  sessionId: {
    type: String,
    required: true,
    unique: true,
    immutable: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
    immutable: true
  },
  userAgent: {
    type: String,
    default: 'Unknown device',
    maxlength: 500
  },
  createdAt: {
    type: Date,
    required: true,
    default: Date.now,
    immutable: true
  },
  lastActiveAt: {
    type: Date,
    required: true,
    default: Date.now
  },
  expiresAt: {
    type: Date,
    required: true
  },
  revokedAt: {
    type: Date,
    default: null
  }
}, {
  timestamps: false,
  versionKey: false
});

sessionSchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });

export const Session = mongoose.model('Session', sessionSchema);

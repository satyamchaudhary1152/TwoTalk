import mongoose from 'mongoose';

function isSecureArtworkUrl(value) {
  if (!value) return true;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

const queueItemSchema = new mongoose.Schema({
  itemId: { type: String, required: true, match: /^[\da-f-]{36}$/i },
  providerId: { type: String, required: true, match: /^[a-z0-9-]{1,40}$/ },
  providerTrackId: { type: String, required: true, maxlength: 200 },
  title: { type: String, required: true, trim: true, maxlength: 200 },
  artist: { type: String, required: true, trim: true, maxlength: 200 },
  album: { type: String, default: '', trim: true, maxlength: 200 },
  artworkUrl: {
    type: String,
    default: '',
    maxlength: 2048,
    validate: { validator: isSecureArtworkUrl, message: 'Artwork must use HTTPS.' }
  },
  durationMs: { type: Number, required: true, min: 1, max: 86_400_000 }
}, { _id: false, strict: 'throw' });

const syncPlaySessionSchema = new mongoose.Schema({
  requestId: { type: String, required: true, unique: true, match: /^[\da-f-]{36}$/i },
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true },
  currentForConversation: { type: Boolean, default: true, required: true },
  hostId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  inviteeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  participantIds: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
    required: true,
    validate: {
      validator: (ids) => ids.length === 2 && new Set(ids.map(String)).size === 2,
      message: 'A SyncPlay session must have exactly two distinct participants.'
    }
  },
  status: {
    type: String,
    enum: ['invited', 'active', 'declined', 'cancelled', 'ended', 'expired'],
    default: 'invited',
    required: true
  },
  sequence: { type: Number, default: 0, min: 0 },
  queue: { type: [queueItemSchema], default: [], validate: (items) => items.length <= 50 },
  currentTrackIndex: { type: Number, default: -1, min: -1, max: 49 },
  playback: {
    state: { type: String, enum: ['paused', 'playing'], default: 'paused' },
    positionMs: { type: Number, default: 0, min: 0, max: 86_400_000 },
    anchorAt: { type: Date, default: null }
  },
  recentCommandIds: { type: [String], default: [], validate: (ids) => ids.length <= 64 },
  expiresAt: { type: Date, required: true },
  endedAt: { type: Date, default: null },
  endReason: { type: String, default: '', maxlength: 40 }
}, { timestamps: true });

syncPlaySessionSchema.index(
  { conversationId: 1 },
  { unique: true, partialFilterExpression: { currentForConversation: true }, name: 'one_current_syncplay_per_conversation' }
);
syncPlaySessionSchema.index(
  { participantIds: 1 },
  { unique: true, partialFilterExpression: { currentForConversation: true }, name: 'one_current_syncplay_per_user' }
);
syncPlaySessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'syncplay_session_expiry' });
syncPlaySessionSchema.index({ hostId: 1, status: 1, expiresAt: 1 });
syncPlaySessionSchema.index({ inviteeId: 1, status: 1, expiresAt: 1 });

export const SyncPlaySession = mongoose.model('SyncPlaySession', syncPlaySessionSchema);

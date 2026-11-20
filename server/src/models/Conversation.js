import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema({
  pairKey: { type: String, required: true, unique: true },
  participants: {
    type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }],
    required: true,
    validate: {
      validator: (users) => users.length === 2 && new Set(users.map(String)).size === 2,
      message: 'A conversation must have exactly two distinct participants.'
    }
  },
  lastMessage: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  lastMessageAt: { type: Date, default: null },
  historyCutoffs: { type: Map, of: Date, default: () => new Map() },
  bothHistoryCutoff: { type: Date, default: null }
}, { timestamps: true });

conversationSchema.index({ participants: 1 });
export const Conversation = mongoose.model('Conversation', conversationSchema);

import mongoose from 'mongoose';

const reactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  emoji: { type: String, required: true, maxlength: 12 }
}, { _id: false });

const messageSchema = new mongoose.Schema({
  conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, index: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', default: null },
  type: { type: String, enum: ['text', 'image', 'call'], required: true },
  text: { type: String, maxlength: 5000, default: '' },
  isEdited: { type: Boolean, default: false },
  editedAt: { type: Date, default: null },
  imageUrl: { type: String, default: '' },
  imagePublicId: { type: String, default: '' },
  callId: { type: String, unique: true, sparse: true },
  callType: { type: String, enum: ['audio', 'video'] },
  callStatus: { type: String, enum: ['missed', 'declined', 'ended', 'cancelled', 'failed', 'busy', 'unavailable'] },
  durationSeconds: { type: Number, min: 0, default: 0 },
  status: { type: String, enum: ['sent', 'delivered', 'read'], default: 'sent' },
  reactions: { type: [reactionSchema], default: [] },
  hiddenFor: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: [] },
  deletedForBothAt: { type: Date, default: null },
  clientMessageId: { type: String, required: true, maxlength: 100 }
}, { timestamps: true });

messageSchema.index({ senderId: 1, clientMessageId: 1 }, { unique: true });
messageSchema.index({ conversationId: 1, createdAt: -1, _id: -1 });
export const Message = mongoose.model('Message', messageSchema);

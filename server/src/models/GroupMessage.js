import mongoose from 'mongoose';

const reactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  emoji: { type: String, required: true, maxlength: 12 }
}, { _id: false, strict: 'throw' });

const groupMessageSchema = new mongoose.Schema({
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', required: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  replyTo: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMessage', default: null },
  type: { type: String, enum: ['text', 'image'], required: true },
  text: { type: String, maxlength: 5000, default: '' },
  imageUrl: { type: String, default: '' },
  imagePublicId: { type: String, default: '' },
  isEdited: { type: Boolean, default: false },
  editedAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  reactions: { type: [reactionSchema], default: [] },
  clientMessageId: { type: String, required: true, maxlength: 100 }
}, { timestamps: true, strict: 'throw' });

groupMessageSchema.index({ groupId: 1, createdAt: -1, _id: -1 });
groupMessageSchema.index(
  { groupId: 1, senderId: 1, clientMessageId: 1 },
  { unique: true, name: 'unique_group_sender_client_message' }
);

export const GroupMessage = mongoose.model('GroupMessage', groupMessageSchema);

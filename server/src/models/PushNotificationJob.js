import mongoose from 'mongoose';

const pushNotificationJobSchema = new mongoose.Schema({
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true, unique: true },
  status: { type: String, enum: ['pending', 'sending', 'retry', 'completed', 'failed'], default: 'pending' },
  attemptCount: { type: Number, default: 0 },
  nextAttemptAt: { type: Date, default: Date.now },
  leaseUntil: { type: Date, default: null }
}, { timestamps: true });

pushNotificationJobSchema.index({ status: 1, nextAttemptAt: 1 });
export const PushNotificationJob = mongoose.model('PushNotificationJob', pushNotificationJobSchema);

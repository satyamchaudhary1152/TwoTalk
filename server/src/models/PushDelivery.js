import mongoose from 'mongoose';

const pushDeliverySchema = new mongoose.Schema({
  messageId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message', required: true },
  subscriptionId: { type: mongoose.Schema.Types.ObjectId, ref: 'PushDeviceSubscription', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  status: { type: String, enum: ['pending', 'sending', 'sent', 'suppressed', 'expired', 'failed'], default: 'pending' },
  attemptCount: { type: Number, default: 0 },
  leaseUntil: { type: Date, default: null }
}, { timestamps: true });

pushDeliverySchema.index({ messageId: 1, subscriptionId: 1 }, { unique: true });
pushDeliverySchema.index({ status: 1, leaseUntil: 1 });
export const PushDelivery = mongoose.model('PushDelivery', pushDeliverySchema);

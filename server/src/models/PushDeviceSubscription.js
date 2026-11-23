import mongoose from 'mongoose';

const pushDeviceSubscriptionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  deviceId: { type: String, required: true, match: /^[0-9a-f-]{36}$/i },
  endpoint: { type: String, required: true, unique: true, select: false },
  expirationTime: { type: Date, default: null },
  keys: {
    auth: { type: String, required: true, select: false },
    p256dh: { type: String, required: true, select: false }
  }
}, { timestamps: true });

pushDeviceSubscriptionSchema.index({ userId: 1, deviceId: 1 }, { unique: true });
export const PushDeviceSubscription = mongoose.model('PushDeviceSubscription', pushDeviceSubscriptionSchema);

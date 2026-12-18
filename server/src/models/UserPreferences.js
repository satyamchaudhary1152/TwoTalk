import mongoose from 'mongoose';

const visibilityValues = ['everyone', 'contacts', 'nobody'];
const phoneDiscoveryValues = [...visibilityValues, 'existing_behavior'];

const privacySchema = new mongoose.Schema({
  phoneVisibility: { type: String, enum: visibilityValues, default: 'everyone' },
  phoneDiscovery: { type: String, enum: phoneDiscoveryValues, default: 'existing_behavior' },
  lastSeenVisibility: { type: String, enum: visibilityValues, default: 'everyone' },
  onlineVisibility: { type: String, enum: visibilityValues, default: 'everyone' },
  profilePhotoVisibility: { type: String, enum: visibilityValues, default: 'everyone' },
  aboutVisibility: { type: String, enum: visibilityValues, default: 'everyone' },
  readReceipts: { type: Boolean, default: true }
}, { _id: false, strict: 'throw' });

const userPreferencesSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true,
    index: true
  },
  privacy: { type: privacySchema, default: () => ({}) },
  revision: { type: Number, min: 1, default: 1, validate: Number.isInteger },
  schemaVersion: { type: Number, min: 1, default: 1, validate: Number.isInteger }
}, {
  timestamps: true,
  strict: 'throw'
});

export const UserPreferences = mongoose.model('UserPreferences', userPreferencesSchema);

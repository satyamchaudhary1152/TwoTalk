import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  displayName: { type: String, required: true, trim: true, maxlength: 60 },
  profilePicture: { type: String, default: '' },
  profilePicturePublicId: { type: String, default: '' },
  lastSeen: { type: Date, default: null },
  isOnline: { type: Boolean, default: false }
}, { timestamps: true, toJSON: { transform: (_doc, value) => {
  delete value.passwordHash;
  delete value.__v;
  return value;
} } });

export const User = mongoose.model('User', userSchema);

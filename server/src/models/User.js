import mongoose from 'mongoose';

const phoneNumberPattern = /^\+[1-9]\d{7,14}$/;

const userSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true, lowercase: true, trim: true },
  email: { type: String, lowercase: true, trim: true, default: undefined },
  phoneNumber: {
    type: String,
    select: false,
    match: phoneNumberPattern
  },
  phoneVerified: { type: Boolean, default: false },
  passwordHash: { type: String, required: true, select: false },
  displayName: { type: String, required: true, trim: true, maxlength: 60 },
  profilePicture: { type: String, default: '' },
  profilePicturePublicId: { type: String, default: '' },
  lastSeen: { type: Date, default: null },
  isOnline: { type: Boolean, default: false }
}, {
  timestamps: true,
  autoIndex: false,
  toJSON: { transform: redactPrivateFields },
  toObject: { transform: redactPrivateFields }
});

function redactPrivateFields(_doc, value) {
  delete value.passwordHash;
  delete value.phoneNumber;
  delete value.__v;
  return value;
}

userSchema.index(
  { email: 1 },
  { unique: true, partialFilterExpression: { email: { $type: 'string' } }, name: 'email_present_unique' }
);
userSchema.index(
  { phoneNumber: 1 },
  { unique: true, partialFilterExpression: { phoneNumber: { $type: 'string' } }, name: 'phone_number_unique' }
);

export const User = mongoose.model('User', userSchema);

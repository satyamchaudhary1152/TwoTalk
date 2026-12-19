import mongoose from 'mongoose';

const contactSchema = new mongoose.Schema({
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  contactUserId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },

  contactName: {
    type: String,
    trim: true,
    maxlength: 60,
    default: ''
  }

}, { timestamps: true });

contactSchema.index(
  { ownerId: 1, contactUserId: 1 },
  { unique: true }
);

export const Contact = mongoose.model('Contact', contactSchema);

export default mongoose.model('Contact', contactSchema);
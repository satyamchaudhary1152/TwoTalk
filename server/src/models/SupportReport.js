import mongoose from 'mongoose';

const supportReportSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  category: {
    type: String,
    enum: ['account', 'privacy', 'messaging', 'media', 'calls', 'notifications', 'other'],
    required: true
  },
  description: { type: String, required: true, maxlength: 5000 },
  technicalDetails: { type: String, default: '', maxlength: 2000 },
  status: { type: String, enum: ['open', 'in_progress', 'closed'], default: 'open' }
}, { timestamps: true, versionKey: false });

export const SupportReport = mongoose.model('SupportReport', supportReportSchema);

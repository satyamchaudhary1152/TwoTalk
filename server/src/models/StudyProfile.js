import mongoose from 'mongoose';

function isValidTimeZone(value) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

const studyProfileSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  timeZone: { type: String, default: 'UTC', validate: isValidTimeZone },
  dailyGoalMinutes: { type: Number, min: 15, max: 1440, default: 240, validate: Number.isInteger },
  activityVisibility: { type: String, enum: ['group_members', 'private'], default: 'group_members' }
}, { timestamps: true, strict: 'throw' });

export const StudyProfile = mongoose.model('StudyProfile', studyProfileSchema);

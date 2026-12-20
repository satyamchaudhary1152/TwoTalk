import mongoose from 'mongoose';
import { env } from '../config/env.js';

const memberSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: ['owner', 'admin', 'member'], required: true },
  joinedAt: { type: Date, default: Date.now },
  lastReadAt: { type: Date, default: Date.now },
  historyCutoffAt: { type: Date, default: null },
  studyActivityVisible: { type: Boolean, default: true },
  notificationLevel: { type: String, enum: ['all', 'mentions', 'muted'], default: 'all' }
}, { _id: false, strict: 'throw' });

const invitationSchema = new mongoose.Schema({
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  invitedUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  tokenHash: { type: String, default: null, select: false },
  expiresAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now }
}, { timestamps: false, strict: 'throw' });

const settingsSchema = new mongoose.Schema({
  memberCanInvite: { type: Boolean, default: false },
  memberCanEditGroup: { type: Boolean, default: false },
  memberCanSendMessages: { type: Boolean, default: true },
  memberCanCreateInviteLinks: { type: Boolean, default: false },
  adminApprovalRequired: { type: Boolean, default: false },
  studyActivityVisibility: {
    type: String,
    enum: ['members', 'admins', 'hidden'],
    default: 'members'
  },
  weeklyStudyGoalMinutes: { type: Number, min: 60, max: 10080, default: 600, validate: Number.isInteger }
}, { _id: false, strict: 'throw' });

const groupSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 1, maxlength: 60 },
  description: { type: String, default: '', trim: true, maxlength: 500 },
  avatarUrl: { type: String, default: '' },
  avatarPublicId: { type: String, default: '' },
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  visibility: { type: String, enum: ['private', 'invite'], default: 'private' },
  members: {
    type: [memberSchema],
    required: true,
    validate: {
      validator: (members) => members.length >= 1 && members.length <= env.GROUP_MAX_MEMBERS,
      message: 'Group member limit reached.'
    }
  },
  invitations: { type: [invitationSchema], default: [] },
  settings: { type: settingsSchema, default: () => ({}) },
  lastMessageId: { type: mongoose.Schema.Types.ObjectId, ref: 'GroupMessage', default: null },
  lastMessageAt: { type: Date, default: null },
  deletedAt: { type: Date, default: null },
  deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true, strict: 'throw' });

groupSchema.index({ 'members.userId': 1, deletedAt: 1, updatedAt: -1 });
groupSchema.index({ 'invitations.invitedUserId': 1, 'invitations.expiresAt': 1 });
groupSchema.index({ 'invitations.tokenHash': 1 });

export const Group = mongoose.model('Group', groupSchema);

import mongoose from 'mongoose';

const blockedUserSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },

    blockedUserId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    }
  },
  {
    timestamps: true
  }
);

blockedUserSchema.index(
  { ownerId: 1, blockedUserId: 1 },
  { unique: true }
);

const BlockedUser = mongoose.model(
  'BlockedUser',
  blockedUserSchema
);

export default BlockedUser;
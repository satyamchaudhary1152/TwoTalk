import { Router } from 'express';
import mongoose from 'mongoose';
import { authenticate } from '../middleware/auth.js';
import { User } from '../models/User.js';
import BlockedUser from '../models/BlockedUser.js';

const router = Router();

router.use(authenticate);

// Get blocked users
router.get('/', async (req, res, next) => {
  try {
    const blockedUsers = await BlockedUser.find({
      ownerId: req.user._id
    })
      .populate('blockedUserId', 'username displayName profilePicture')
      .sort({ createdAt: -1 });

    res.json({ blockedUsers });
  } catch (error) {
    next(error);
  }
});

// Block a user
router.post('/:userId', async (req, res, next) => {
  try {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({
        error: 'Invalid user ID.'
      });
    }

    if (String(req.user._id) === userId.toLowerCase()) {
      return res.status(400).json({
        error: 'You cannot block yourself.'
      });
    }

    const user = await User.findById(userId).select('_id');

    if (!user) {
      return res.status(404).json({
        error: 'User not found.'
      });
    }

    await BlockedUser.updateOne(
      {
        ownerId: req.user._id,
        blockedUserId: userId
      },
      {
        $setOnInsert: {
          ownerId: req.user._id,
          blockedUserId: userId
        }
      },
      { upsert: true }
    );

    res.json({
      message: 'User blocked successfully.'
    });
  } catch (error) {
    next(error);
  }
});

// Unblock a user
router.delete('/:userId', async (req, res, next) => {
  try {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({
        error: 'Invalid user ID.'
      });
    }

    await BlockedUser.deleteOne({
      ownerId: req.user._id,
      blockedUserId: userId
    });

    res.json({
      message: 'User unblocked successfully.'
    });
  } catch (error) {
    next(error);
  }
});

export default router;
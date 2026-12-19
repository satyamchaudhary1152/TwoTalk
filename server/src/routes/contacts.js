import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';

import { authenticate } from '../middleware/auth.js';
import { User } from '../models/User.js';
import Contact from '../models/Contact.js';
import BlockedUser from '../models/BlockedUser.js';

const router = Router();

router.use(authenticate);

const contactSchema = z.object({
  userId: z.string().refine(
    (value) => mongoose.isValidObjectId(value),
    'Invalid user ID.'
  ),
  contactName: z.string().trim().max(60).optional()
}).strict();

// Get all contacts
router.get('/', async (req, res, next) => {
  try {
    const contacts = await Contact.find({
      ownerId: req.user._id
    })
      .populate('contactUserId', 'username displayName profilePicture')
      .sort({ createdAt: -1 });

    res.json({ contacts });
  } catch (error) {
    next(error);
  }
});

// Add a contact
router.post('/', async (req, res, next) => {
  try {
    const { userId, contactName } = contactSchema.parse(req.body);

    if (String(req.user._id) === userId) {
      return res.status(400).json({
        error: 'You cannot add yourself as a contact.'
      });
    }

    const user = await User.findById(userId).select('_id');

    if (!user) {
      return res.status(404).json({
        error: 'User not found.'
      });
    }

    const blocked = await BlockedUser.exists({
      $or: [
        { ownerId: req.user._id, blockedUserId: userId },
        { ownerId: userId, blockedUserId: req.user._id }
      ]
    });

    if (blocked) {
      return res.status(403).json({
        error: 'Contact cannot be added.'
      });
    }

    const contact = await Contact.create({
      ownerId: req.user._id,
      contactUserId: userId,
      contactName: contactName || ''
    });

    res.status(201).json({
      message: 'Contact added successfully.',
      contact
    });
  } catch (error) {
    if (error.name === 'ZodError') {
      return res.status(400).json({
        error: 'Invalid contact details.'
      });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        error: 'Contact already exists.'
      });
    }

    next(error);
  }
});

// Remove a contact
router.delete('/:userId', async (req, res, next) => {
  try {
    const { userId } = req.params;

    if (!mongoose.isValidObjectId(userId)) {
      return res.status(400).json({
        error: 'Invalid user ID.'
      });
    }

    const contact = await Contact.findOneAndDelete({
      ownerId: req.user._id,
      contactUserId: userId
    });

    if (!contact) {
      return res.status(404).json({
        error: 'Contact not found.'
      });
    }

    res.json({
      message: 'Contact removed successfully.'
    });
  } catch (error) {
    next(error);
  }
});

export default router;
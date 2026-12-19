import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { SupportReport } from '../models/SupportReport.js';

const router = Router();
const reportSchema = z.object({
  category: z.enum(['account', 'privacy', 'messaging', 'media', 'calls', 'notifications', 'other']),
  description: z.string().trim().min(10).max(5000),
  technicalDetails: z.string().trim().max(2000).optional().default('')
}).strict();

router.use(authenticate);
router.post('/', rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  keyGenerator: (req) => String(req.user._id),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many reports from this account. Try again later.' }
}), rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many reports from this network. Try again later.' }
}), async (req, res, next) => {
  try {
    const input = reportSchema.parse(req.body);
    const report = await SupportReport.create({
      user: req.user._id,
      ...input
    });
    return res.status(201).json({
      report: { id: String(report._id), status: report.status, createdAt: report.createdAt }
    });
  } catch (error) {
    if (error?.name === 'ZodError') {
      return res.status(400).json({
        error: 'Please check the report details.',
        details: error.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message
        }))
      });
    }
    return next(error);
  }
});

export default router;

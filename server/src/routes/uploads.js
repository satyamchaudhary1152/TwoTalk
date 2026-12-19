import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/auth.js';
import { ensureCloudinaryConfigured, uploadImage } from '../services/cloudinary.js';
import { env } from '../config/env.js';
import { hasAllowedImageSignature } from '../utils/imageValidation.js';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_IMAGE_SIZE_MB * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, callback) => {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      const error = new Error('Unsupported image type.');
      error.status = 415;
      callback(error);
      return;
    }
    callback(null, true);
  }
});

router.post('/image', authenticate, upload.single('image'), async (req, res, next) => {
  try {
    ensureCloudinaryConfigured();
    if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.' });
    if (!hasAllowedImageSignature(req.file.buffer, req.file.mimetype)) {
      return res.status(415).json({ error: 'The uploaded file is not a supported image.' });
    }
    const uploaded = await uploadImage(req.file.buffer, req.user._id);
    res.status(201).json({ image: uploaded });
  } catch (error) {
    next(error);
  }
});

export default router;

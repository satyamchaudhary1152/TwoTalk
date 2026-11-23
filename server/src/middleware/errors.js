import multer from 'multer';
import { env } from '../config/env.js';

export function notFound(_req, res) {
  res.status(404).json({ error: 'Not found.' });
}

export function errorHandler(error, _req, res, _next) {
  if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: error.message });
  }
  if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: `Image must be no larger than ${env.MAX_IMAGE_SIZE_MB} MB.` });
  }
  if (error?.name === 'ZodError') return res.status(400).json({ error: 'Invalid request.', details: error.issues });
  if (error?.code === 11000) {
    const duplicateFields = Object.keys(error.keyPattern ?? {});
    if (duplicateFields.some((field) => ['username', 'phoneNumber'].includes(field))) {
      return res.status(409).json({ error: 'That username or phone number is already in use.' });
    }
    return res.status(409).json({ error: 'This message has already been sent.' });
  }
  if (error?.name === 'ValidationError') return res.status(400).json({ error: 'Invalid data.' });
  if (error?.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier.' });
  if (error?.message === 'Unsupported image type.') return res.status(415).json({ error: error.message });
  console.error(error);
  res.status(500).json({ error: 'An unexpected server error occurred.' });
}

import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env.js';

const configured = Boolean(env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET);
if (configured) {
  cloudinary.config({
    cloud_name: env.CLOUDINARY_CLOUD_NAME,
    api_key: env.CLOUDINARY_API_KEY,
    api_secret: env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

export function ensureCloudinaryConfigured() {
  if (!configured) {
    const error = new Error('Image uploads are not configured on the server.');
    error.status = 503;
    throw error;
  }
}

export function uploadImage(buffer, userId) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream({
      folder: `twotalk/user_${String(userId)}`,
      resource_type: 'image',
      transformation: [{ width: 2048, height: 2048, crop: 'limit' }]
    }, (error, result) => {
      if (error) reject(error);
      else resolve({ url: result.secure_url, publicId: result.public_id });
    });
    stream.end(buffer);
  });
}

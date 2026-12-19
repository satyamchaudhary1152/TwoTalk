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

export async function listUserImages(userId) {
  ensureCloudinaryConfigured();
  const prefix = `twotalk/user_${String(userId)}/`;
  const resources = [];
  let nextCursor;

  do {
    const page = await cloudinary.api.resources({
      type: 'upload',
      resource_type: 'image',
      prefix,
      max_results: 500,
      ...(nextCursor ? { next_cursor: nextCursor } : {})
    });
    resources.push(...(page.resources ?? []));
    nextCursor = page.next_cursor;
  } while (nextCursor);

  return resources.filter((resource) => resource.public_id.startsWith(prefix));
}

export async function deleteUserImage(publicId, userId) {
  ensureCloudinaryConfigured();
  const prefix = `twotalk/user_${String(userId)}/`;
  if (typeof publicId !== 'string' || !publicId.startsWith(prefix)) {
    throw Object.assign(new Error('Image is not owned by this account.'), { status: 403 });
  }

  const { resources = [] } = await cloudinary.api.resources_by_ids([publicId], {
    resource_type: 'image'
  });
  const resource = resources.find((item) => item.public_id === publicId);
  if (!resource || !resource.public_id.startsWith(prefix)) {
    throw Object.assign(new Error('Image not found.'), { status: 404 });
  }

  const result = await cloudinary.uploader.destroy(publicId, {
    invalidate: true,
    resource_type: 'image'
  });
  if (result.result !== 'ok' && result.result !== 'not found') {
    throw Object.assign(new Error('Cloudinary could not delete this image.'), { status: 502 });
  }
}

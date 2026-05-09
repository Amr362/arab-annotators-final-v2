// =============================================
// Arab Annotators - File Storage
// Cloudinary (production) | Local (dev fallback)
// =============================================
import { v2 as cloudinary } from 'cloudinary';
import fs   from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const USE_CLOUDINARY = !!(
  process.env.CLOUDINARY_CLOUD_NAME &&
  process.env.CLOUDINARY_API_KEY    &&
  process.env.CLOUDINARY_API_SECRET
);

if (USE_CLOUDINARY) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key:    process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
  });
  console.log('☁️  File storage: Cloudinary');
} else {
  console.log('📁  File storage: Local (set CLOUDINARY_* env vars for production)');
}

// ── Upload ────────────────────────────────────
export async function uploadFile(localPath, options = {}) {
  if (USE_CLOUDINARY) {
    return uploadToCloudinary(localPath, options);
  }
  return keepLocal(localPath, options);
}

// ── Delete ────────────────────────────────────
export async function deleteFile(publicIdOrFilename) {
  if (USE_CLOUDINARY && publicIdOrFilename) {
    try {
      await cloudinary.uploader.destroy(publicIdOrFilename);
    } catch (e) {
      console.warn('Cloudinary delete failed:', e.message);
    }
  }
}

// ── Cloudinary ────────────────────────────────
async function uploadToCloudinary(localPath, { taskId, originalName, mimetype }) {
  const isImage = mimetype?.startsWith('image/');
  const folder  = `arab-annotators/tasks/${taskId || 'general'}`;

  const result = await cloudinary.uploader.upload(localPath, {
    folder,
    resource_type: isImage ? 'image' : 'raw',
    public_id:     sanitizeName(originalName),
    overwrite:     false,
    // Auto-format + quality for images
    ...(isImage ? { transformation: [{ quality: 'auto', fetch_format: 'auto' }] } : {}),
  });

  // Remove temp local file
  fs.unlink(localPath, () => {});

  return {
    url:       result.secure_url,
    publicId:  result.public_id,
    provider:  'cloudinary',
    width:     result.width,
    height:    result.height,
    bytes:     result.bytes,
  };
}

// ── Local fallback (dev) ──────────────────────
function keepLocal(localPath, { originalName }) {
  const uploadsDir = path.join(__dirname, '../uploads');
  const filename   = path.basename(localPath);
  const destPath   = path.join(uploadsDir, filename);

  // File is already in uploads dir (multer put it there)
  if (localPath !== destPath) {
    fs.renameSync(localPath, destPath);
  }

  return {
    url:      `/uploads/${filename}`,
    publicId: null,
    provider: 'local',
  };
}

// ── Helpers ───────────────────────────────────
function sanitizeName(name = '') {
  return name
    .replace(/\.[^.]+$/, '')           // remove extension
    .replace(/[^a-zA-Z0-9_-]/g, '_')  // safe chars only
    .slice(0, 80);
}

export function isCloudinaryEnabled() {
  return USE_CLOUDINARY;
}

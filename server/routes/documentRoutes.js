import { Router } from 'express';
import multer from 'multer';
import {
  ALLOWED_MIME_TYPES,
  MAX_DOCUMENT_SIZE_BYTES,
  createDocumentHandlers,
} from '../controllers/documentController.js';
import { noStoreCache, requireAuth, requireRole } from '../middleware/auth.js';
import { ApiError } from '../middleware/errorHandler.js';
import { documentLimiter, uploadLimiter } from '../middleware/rateLimiter.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_DOCUMENT_SIZE_BYTES,
    files: 1,
    fields: 5,
    fieldSize: 1024,
  },
  fileFilter: (_req, file, cb) => {
    const mime = String(file?.mimetype || '').toLowerCase().trim();
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      return cb(
        new ApiError(
          400,
          'UNSUPPORTED_FILE_TYPE',
          'Unsupported file type. Allowed types: PDF, PNG, JPEG, WEBP.'
        )
      );
    }
    return cb(null, true);
  },
});

function handleSingleFileUpload(req, res, next) {
  upload.single('file')(req, res, (err) => {
    if (!err) return next();
    if (err instanceof ApiError) return next(err);
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new ApiError(413, 'FILE_TOO_LARGE', 'File size exceeds the 5 MB limit.'));
      }
      return next(new ApiError(400, 'UPLOAD_ERROR', err.message || 'Invalid file upload.'));
    }
    return next(err);
  });
}

export function createDocumentRouter(deps = {}) {
  const router = Router();
  const handlers = createDocumentHandlers(deps);

  router.use(requireAuth, noStoreCache, documentLimiter);

  router.post('/upload', uploadLimiter, handleSingleFileUpload, handlers.uploadDocument);
  router.get('/mine', handlers.listMyDocuments);
  router.get('/user/:identityId', requireRole('admin', 'verifier'), handlers.listUserDocuments);
  router.get('/:id/verify', handlers.verifyDocument);
  router.get('/:id/download', handlers.downloadDocument);
  router.delete('/:id', handlers.deleteDocument);

  return router;
}

export default createDocumentRouter();

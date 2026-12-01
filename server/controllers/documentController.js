import path from 'node:path';
import mongoose from 'mongoose';
import { ApiError, asyncHandler } from '../middleware/errorHandler.js';
import IdentityDocument, { DOCUMENT_TYPES } from '../models/IdentityDocument.js';
import {
  decryptDocument as defaultDecryptDocument,
  encryptDocument as defaultEncryptDocument,
} from '../services/encryptionService.js';
import {
  PinataServiceError,
  retrieveEncryptedDocument as defaultRetrieveEncryptedDocument,
  unpinDocument as defaultUnpinDocument,
  uploadEncryptedDocument as defaultUploadEncryptedDocument,
} from '../services/pinataService.js';

export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF_MARKER = Buffer.from('%PDF-');

/**
 * Validates actual file magic bytes against the declared MIME type.
 * For PDFs, permits up to 1024 leading bytes (BOM, whitespace, or header metadata per PDF spec).
 */
export function validateFileSignature(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return false;

  switch (mimeType) {
    case 'application/pdf': {
      const headerSlice = buffer.subarray(0, 1024);
      return headerSlice.indexOf(PDF_MARKER) !== -1;
    }
    case 'image/png':
      return buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC);
    case 'image/jpeg':
      return (
        buffer.length >= 3 &&
        buffer[0] === 0xff &&
        buffer[1] === 0xd8 &&
        buffer[2] === 0xff
      );
    case 'image/webp':
      return (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

/**
 * Sanitizes a user-supplied filename to prevent path traversal and header injection.
 */
export function sanitizeOriginalFilename(rawName = '') {
  const base = path.basename(String(rawName || 'document'));
  const cleaned = base
    .replace(/[\r\n\0"\\]/g, '')
    .replace(/\.{2,}/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .slice(0, 255);
  return cleaned || 'document';
}

function canReadDocument(reqUser, doc) {
  const isOwner = String(doc.owner) === String(reqUser._id);
  return isOwner || reqUser.role === 'admin' || reqUser.role === 'verifier';
}

function canDeleteDocument(reqUser, doc) {
  const isOwner = String(doc.owner) === String(reqUser._id);
  return isOwner || reqUser.role === 'admin';
}

function mapCryptoOrPinataError(err) {
  if (err instanceof ApiError) return err;
  if (err instanceof PinataServiceError) {
    return new ApiError(err.status, err.code, err.message);
  }
  return null;
}

export function createDocumentHandlers(deps = {}) {
  const encryptDocument = deps.encryptDocument || defaultEncryptDocument;
  const decryptDocument = deps.decryptDocument || defaultDecryptDocument;
  const uploadEncryptedDocument = deps.uploadEncryptedDocument || defaultUploadEncryptedDocument;
  const retrieveEncryptedDocument =
    deps.retrieveEncryptedDocument || defaultRetrieveEncryptedDocument;
  const unpinDocument = deps.unpinDocument || defaultUnpinDocument;
  const DocumentModel = deps.DocumentModel || IdentityDocument;

  // POST /api/documents/upload
  const uploadDocument = asyncHandler(async (req, res) => {
    const documentType = typeof req.body?.documentType === 'string' ? req.body.documentType.trim() : '';
    if (!DOCUMENT_TYPES.includes(documentType)) {
      throw new ApiError(
        400,
        'INVALID_DOCUMENT_TYPE',
        `documentType must be one of: ${DOCUMENT_TYPES.join(', ')}.`
      );
    }

    if (!req.file || !Buffer.isBuffer(req.file.buffer) || req.file.buffer.length === 0) {
      throw new ApiError(400, 'EMPTY_FILE', 'A non-empty document file is required.');
    }

    const mimeType = String(req.file.mimetype || '').toLowerCase().trim();
    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      throw new ApiError(
        400,
        'UNSUPPORTED_FILE_TYPE',
        'Unsupported file type. Allowed types: PDF, PNG, JPEG, WEBP.'
      );
    }

    if (req.file.buffer.length > MAX_DOCUMENT_SIZE_BYTES) {
      throw new ApiError(413, 'FILE_TOO_LARGE', 'File size exceeds the 5 MB limit.');
    }

    if (!validateFileSignature(req.file.buffer, mimeType)) {
      throw new ApiError(
        400,
        'UNSUPPORTED_FILE_TYPE',
        'File content does not match the declared file type.'
      );
    }

    const safeName = sanitizeOriginalFilename(req.file.originalname);
    const sizeBytes = req.file.buffer.length;

    // Always derive owner and identityId from authenticated req.user
    const owner = req.user._id;
    const identityId = req.user.identityId;

    let encrypted;
    try {
      encrypted = encryptDocument(req.file.buffer, {
        context: { identityId, ownerId: String(owner) },
      });
    } finally {
      req.file.buffer.fill(0);
    }

    let pinResult;
    try {
      pinResult = await uploadEncryptedDocument({
        ciphertext: encrypted.ciphertext,
      });
    } catch (err) {
      const mapped = mapCryptoOrPinataError(err);
      if (mapped) throw mapped;
      throw err;
    }

    let createdDoc;
    try {
      createdDoc = await DocumentModel.create({
        owner,
        identityId,
        documentType,
        originalName: safeName,
        mimeType,
        sizeBytes,
        cid: pinResult.cid,
        integrityHash: encrypted.integrityHash,
        encryption: {
          algorithm: encrypted.algorithm,
          envelopeVersion: encrypted.envelopeVersion,
          keyVersion: encrypted.keyVersion,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          wrappedDek: encrypted.wrappedDek,
        },
      });
    } catch (dbErr) {
      // Compensating cleanup: attempt to unpin orphaned ciphertext if DB persistence fails.
      try {
        await unpinDocument(pinResult.cid);
      } catch {
        console.error(`Orphaned Pinata CID cleanup failed for ${pinResult.cid}`);
      }
      throw dbErr;
    }

    res.status(201).json({
      message: 'Document encrypted and stored on IPFS.',
      document: createdDoc.toSafeMetadata(),
    });
  });

  // GET /api/documents/mine
  const listMyDocuments = asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = { owner: req.user._id };
    const [docs, total] = await Promise.all([
      DocumentModel.find(filter).sort({ uploadedAt: -1 }).skip(skip).limit(limit),
      DocumentModel.countDocuments(filter),
    ]);

    res.json({
      documents: docs.map((d) => d.toSafeMetadata()),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  });

  // GET /api/documents/user/:identityId (Admin & Verifier only)
  const listUserDocuments = asyncHandler(async (req, res) => {
    const identityId = typeof req.params.identityId === 'string' ? req.params.identityId.trim() : '';
    if (!identityId) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'A valid identityId is required.');
    }

    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = { identityId };
    const [docs, total] = await Promise.all([
      DocumentModel.find(filter).sort({ uploadedAt: -1 }).skip(skip).limit(limit),
      DocumentModel.countDocuments(filter),
    ]);

    res.json({
      identityId,
      documents: docs.map((d) => d.toSafeMetadata()),
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  });

  // GET /api/documents/:id/verify
  const verifyDocument = asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid document ID.');
    }

    const doc = await DocumentModel.findById(id).select(
      '+encryption.iv +encryption.authTag +encryption.wrappedDek'
    );
    if (!doc) {
      throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    }

    if (!canReadDocument(req.user, doc)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to verify this document.');
    }

    let ciphertext;
    try {
      ciphertext = await retrieveEncryptedDocument(doc.cid);
    } catch (err) {
      const mapped = mapCryptoOrPinataError(err);
      if (mapped) throw mapped;
      throw err;
    }

    try {
      const result = decryptDocument({
        ciphertext,
        iv: doc.encryption.iv,
        authTag: doc.encryption.authTag,
        wrappedDek: doc.encryption.wrappedDek,
        expectedIntegrityHash: doc.integrityHash,
        envelopeVersion: doc.encryption?.envelopeVersion || 1,
        context: { identityId: doc.identityId, ownerId: String(doc.owner) },
      });

      // Zero out decrypted plaintext immediately (never returned by /verify)
      result.plaintext.fill(0);

      res.json({
        verified: true,
        integrityStatus: 'INTACT',
        id: String(doc._id),
        cid: doc.cid,
        integrityHash: result.integrityHash,
        verificationStatus: doc.verificationStatus,
        verifiedAt: new Date().toISOString(),
      });
    } catch {
      throw new ApiError(
        422,
        'INTEGRITY_VERIFICATION_FAILED',
        'Document integrity verification failed. Ciphertext or metadata may be tampered.'
      );
    }
  });

  // GET /api/documents/:id/download
  const downloadDocument = asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid document ID.');
    }

    const doc = await DocumentModel.findById(id).select(
      '+encryption.iv +encryption.authTag +encryption.wrappedDek'
    );
    if (!doc) {
      throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    }

    if (!canReadDocument(req.user, doc)) {
      throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to download this document.');
    }

    let ciphertext;
    try {
      ciphertext = await retrieveEncryptedDocument(doc.cid);
    } catch (err) {
      const mapped = mapCryptoOrPinataError(err);
      if (mapped) throw mapped;
      throw err;
    }

    let decrypted;
    try {
      decrypted = decryptDocument({
        ciphertext,
        iv: doc.encryption.iv,
        authTag: doc.encryption.authTag,
        wrappedDek: doc.encryption.wrappedDek,
        expectedIntegrityHash: doc.integrityHash,
        envelopeVersion: doc.encryption?.envelopeVersion || 1,
        context: { identityId: doc.identityId, ownerId: String(doc.owner) },
      });
    } catch {
      throw new ApiError(
        422,
        'INTEGRITY_VERIFICATION_FAILED',
        'Document failed integrity verification and cannot be downloaded.'
      );
    }

    let cleaned = false;
    const zeroPlaintext = () => {
      if (!cleaned && Buffer.isBuffer(decrypted?.plaintext)) {
        decrypted.plaintext.fill(0);
        cleaned = true;
      }
    };
    res.once('finish', zeroPlaintext);
    res.once('close', zeroPlaintext);

    const safeFilename = sanitizeOriginalFilename(doc.originalName);
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(decrypted.plaintext.length));
    res.send(decrypted.plaintext);
  });

  // DELETE /api/documents/:id
  const deleteDocument = asyncHandler(async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid document ID.');
    }

    const doc = await DocumentModel.findById(id);
    if (!doc) {
      throw new ApiError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    }

    if (!canDeleteDocument(req.user, doc)) {
      throw new ApiError(403, 'FORBIDDEN', 'Only the document owner or an admin can delete this document.');
    }

    // Note: Concurrent deletion requests for the same document may trigger redundant Pinata
    // lookup/unpin calls before the MongoDB record is removed; the 404 PINATA_FILE_NOT_FOUND
    // handler below keeps database cleanup consistent without requiring a distributed lock.
    let alreadyMissingOnPinata = false;
    try {
      await unpinDocument(doc.cid);
    } catch (err) {
      if (
        err instanceof PinataServiceError &&
        err.code === 'PINATA_FILE_NOT_FOUND' &&
        err.status === 404
      ) {
        alreadyMissingOnPinata = true;
        console.warn(`Pinata file already absent for CID ${doc.cid}; removing stale MongoDB record.`);
      } else {
        // Preserve MongoDB record on genuine Pinata failure so the caller does not silently lose tracking.
        const mapped = mapCryptoOrPinataError(err);
        if (mapped) throw mapped;
        throw err;
      }
    }

    await DocumentModel.deleteOne({ _id: doc._id });

    res.json({
      message: alreadyMissingOnPinata
        ? 'Document was already absent on Pinata and its database record was removed.'
        : 'Document unpinned from Pinata and deleted.',
      id: String(doc._id),
      cid: doc.cid,
      alreadyMissingOnPinata,
      note: 'Unpinning removes the pin from Pinata but does not guarantee removal from external IPFS nodes.',
    });
  });

  return {
    uploadDocument,
    listMyDocuments,
    listUserDocuments,
    verifyDocument,
    downloadDocument,
    deleteDocument,
  };
}

const defaultHandlers = createDocumentHandlers();
export const {
  uploadDocument,
  listMyDocuments,
  listUserDocuments,
  verifyDocument,
  downloadDocument,
  deleteDocument,
} = defaultHandlers;

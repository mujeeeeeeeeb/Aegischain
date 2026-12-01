import mongoose from 'mongoose';
import { isValidCid } from '../services/pinataService.js';

export const DOCUMENT_TYPES = [
  'passport',
  'national_id',
  'drivers_license',
  'proof_of_address',
  'other',
];

export const VERIFICATION_STATUSES = ['pending', 'verified', 'rejected'];

const INTEGRITY_HASH_REGEX = /^0x[0-9a-f]{64}$/;
const IV_HEX_REGEX = /^[0-9a-fA-F]{24}$/;
const AUTH_TAG_HEX_REGEX = /^[0-9a-fA-F]{32}$/;
const WRAPPED_DEK_REGEX = /^(?:v[1-9][0-9]*:)?[0-9a-fA-F]{24}:[0-9a-fA-F]{32}:[0-9a-fA-F]{64}$/;
const KEY_VERSION_REGEX = /^v[1-9][0-9]*$/;

const encryptionSchema = new mongoose.Schema(
  {
    algorithm: {
      type: String,
      enum: ['aes-256-gcm'],
      default: 'aes-256-gcm',
      required: true,
    },
    envelopeVersion: {
      type: Number,
      enum: [1, 2],
      default: 1,
    },
    keyVersion: {
      type: String,
      default: 'v1',
      select: false,
      validate: {
        validator: (v) => typeof v === 'string' && KEY_VERSION_REGEX.test(v),
        message: 'Encryption keyVersion must match format v1, v2, etc.',
      },
    },
    iv: {
      type: String,
      required: true,
      select: false,
      validate: {
        validator: (v) => typeof v === 'string' && IV_HEX_REGEX.test(v),
        message: 'Encryption IV must be a 12-byte (24-char) hex string.',
      },
    },
    authTag: {
      type: String,
      required: true,
      select: false,
      validate: {
        validator: (v) => typeof v === 'string' && AUTH_TAG_HEX_REGEX.test(v),
        message: 'Encryption authentication tag must be a 16-byte (32-char) hex string.',
      },
    },
    wrappedDek: {
      type: String,
      required: true,
      select: false,
      validate: {
        validator: (v) => typeof v === 'string' && WRAPPED_DEK_REGEX.test(v),
        message: 'Wrapped DEK format is invalid.',
      },
    },
  },
  { _id: false }
);

function stripSensitiveEncryption(_doc, ret) {
  if (ret.encryption) {
    delete ret.encryption.iv;
    delete ret.encryption.authTag;
    delete ret.encryption.wrappedDek;
    delete ret.encryption.keyVersion;
  }
  delete ret.pinataFileId;
  return ret;
}

const identityDocumentSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
      immutable: true,
    },
    identityId: {
      type: String,
      required: true,
      trim: true,
      index: true,
      immutable: true,
    },
    documentType: {
      type: String,
      enum: DOCUMENT_TYPES,
      required: true,
    },
    originalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    mimeType: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    sizeBytes: {
      type: Number,
      required: true,
      min: 1,
    },
    cid: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      validate: {
        validator: (v) => isValidCid(v),
        message: 'CID must be a valid IPFS CIDv0 or CIDv1.',
      },
    },
    pinataFileId: {
      type: String,
      default: null,
      trim: true,
      select: false,
    },
    integrityHash: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      validate: {
        validator: (v) => typeof v === 'string' && INTEGRITY_HASH_REGEX.test(v),
        message: 'Integrity hash must be a 0x-prefixed 32-byte hex string.',
      },
    },
    encryption: {
      type: encryptionSchema,
      required: true,
    },
    verificationStatus: {
      type: String,
      enum: VERIFICATION_STATUSES,
      default: 'pending',
    },
    anchorTxHash: {
      type: String,
      default: null,
      trim: true,
    },
    uploadedAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    timestamps: true,
    toJSON: { transform: stripSensitiveEncryption },
    toObject: { transform: stripSensitiveEncryption },
  }
);

identityDocumentSchema.index({ owner: 1, uploadedAt: -1 });
identityDocumentSchema.index({ identityId: 1, uploadedAt: -1 });

/**
 * Explicit safe metadata projection for API responses.
 */
identityDocumentSchema.methods.toSafeMetadata = function toSafeMetadata() {
  return {
    id: String(this._id),
    owner: String(this.owner),
    identityId: this.identityId,
    documentType: this.documentType,
    originalName: this.originalName,
    mimeType: this.mimeType,
    sizeBytes: this.sizeBytes,
    cid: this.cid,
    integrityHash: this.integrityHash,
    encryption: {
      algorithm: this.encryption?.algorithm || 'aes-256-gcm',
    },
    verificationStatus: this.verificationStatus,
    anchorTxHash: this.anchorTxHash || null,
    uploadedAt: this.uploadedAt,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export default mongoose.model('IdentityDocument', identityDocumentSchema);

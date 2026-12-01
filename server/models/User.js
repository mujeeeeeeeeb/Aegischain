import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    // Project-specific DID-style identifier: did:aegischain:<UUID>.
    // NOT a standards-compliant W3C DID and not anchored on a blockchain (yet).
    identityId: { type: String, required: true, unique: true, immutable: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    // select:false keeps the hash out of every query unless explicitly requested.
    passwordHash: { type: String, required: true, select: false },
    // Role-based access control: admin | verifier | user
    role: {
      type: String,
      enum: ['admin', 'verifier', 'user'],
      default: 'user',
      required: true,
    },
    // Checksummed Ethereum wallet address, linked via signed challenge.
    // Omitted until linked; partial unique index enforces 1:1 wallet-to-account mapping.
    walletAddress: { type: String, trim: true },
    walletLinkedAt: { type: Date, default: null },
    // Off-chain 32-byte random salt for randomized commitment rotation.
    // select:false keeps it out of general queries and public directory responses.
    commitmentSalt: { type: String, select: false, default: null },
    commitmentRotatedAt: { type: Date, default: null },
  },
  { timestamps: true } // createdAt / updatedAt
);

userSchema.index(
  { walletAddress: 1 },
  { unique: true, partialFilterExpression: { walletAddress: { $type: 'string' } } }
);

// The only shape of a user that may leave the server.
userSchema.methods.toProfile = function toProfile() {
  return {
    identityId: this.identityId,
    name: this.name,
    email: this.email,
    role: this.role,
    walletAddress: this.walletAddress || null,
    walletLinkedAt: this.walletLinkedAt || null,
    commitmentRotatedAt: this.commitmentRotatedAt || null,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export default mongoose.model('User', userSchema);

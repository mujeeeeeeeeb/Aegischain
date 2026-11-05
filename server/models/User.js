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
  },
  { timestamps: true } // createdAt / updatedAt
);

// The only shape of a user that may leave the server.
userSchema.methods.toProfile = function toProfile() {
  return {
    identityId: this.identityId,
    name: this.name,
    email: this.email,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export default mongoose.model('User', userSchema);

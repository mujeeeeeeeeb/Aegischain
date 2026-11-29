import mongoose from 'mongoose';

const walletChallengeSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    walletAddress: { type: String, required: true },
    nonce: { type: String, required: true, unique: true },
    message: { type: String, required: true },
    issuedAt: { type: Date, required: true },
    // TTL index automatically purges expired challenges from MongoDB.
    expiresAt: { type: Date, required: true, index: { expires: 0 } },
    usedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('WalletChallenge', walletChallengeSchema);

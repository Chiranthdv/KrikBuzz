import crypto from 'node:crypto';
import mongoose from 'mongoose';

const userSchema = new mongoose.Schema(
  {
    _id: {
      type: String,
      default: () => crypto.randomUUID(),
    },
    emailNormalized: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
      minlength: 1,
      maxlength: 80,
    },
    passwordHash: {
      type: String,
      required: true,
      select: false,
    },
    role: {
      type: String,
      enum: ['fan', 'admin'],
      default: 'fan',
      required: true,
    },
    createdAt: {
      type: Date,
      default: () => new Date(),
      required: true,
    },
  },
  {
    collection: 'users',
    versionKey: false,
    minimize: false,
  }
);

userSchema.index({ emailNormalized: 1 }, { unique: true, name: 'uniq_email_normalized' });

export const UserModel = mongoose.models.User || mongoose.model('User', userSchema);

export function toPublicUser(user) {
  return {
    id: String(user._id),
    email: user.emailNormalized,
    name: user.name,
    role: user.role,
  };
}

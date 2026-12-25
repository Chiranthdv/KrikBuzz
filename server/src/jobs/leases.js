import crypto from 'node:crypto';
import { WriterLeaseModel } from '../matches/models.js';

/**
 * Fenced DB lease with monotonically increasing epoch for single-writer
 * simulator ownership (PDF p. 19). Works across multiple processes/instances
 * because every delivery transaction can verify ownerId + epoch.
 */
export function createLeaseManager({ leaseMs = 15000 } = {}) {
  const ownerId = `writer-${process.pid}-${crypto.randomUUID().slice(0, 8)}`;

  async function acquire(matchId, now = new Date()) {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    const existing = await WriterLeaseModel.findById(matchId).lean();

    if (!existing) {
      try {
        const created = await WriterLeaseModel.create({
          _id: matchId,
          ownerId,
          epoch: 1,
          leaseUntil,
          updatedAt: now,
        });
        return { acquired: true, ownerId, epoch: created.epoch, leaseUntil: created.leaseUntil };
      } catch (err) {
        if (err?.code === 11000) {
          return acquire(matchId, now);
        }
        throw err;
      }
    }

    // Renew if already owned by us, or take over with epoch+1 if expired
    const canRenewOrTakeOver =
      existing.ownerId === ownerId || new Date(existing.leaseUntil).getTime() <= now.getTime();
    if (!canRenewOrTakeOver) {
      return { acquired: false, ownerId: existing.ownerId, epoch: existing.epoch };
    }

    const nextEpoch = existing.ownerId === ownerId ? existing.epoch : existing.epoch + 1;
    const updated = await WriterLeaseModel.findOneAndUpdate(
      {
        _id: matchId,
        epoch: existing.epoch,
        $or: [{ ownerId }, { leaseUntil: { $lte: now } }],
      },
      {
        $set: { ownerId, epoch: nextEpoch, leaseUntil, updatedAt: now },
      },
      { new: true }
    ).lean();

    if (!updated) {
      return { acquired: false, ownerId: existing.ownerId, epoch: existing.epoch };
    }
    return { acquired: true, ownerId, epoch: updated.epoch, leaseUntil: updated.leaseUntil };
  }

  async function assertOwnershipInSession(matchId, epoch, session) {
    const lease = await WriterLeaseModel.findOne({ _id: matchId, ownerId, epoch }).session(session).lean();
    return Boolean(lease);
  }

  async function release(matchId) {
    await WriterLeaseModel.updateOne(
      { _id: matchId, ownerId },
      { $set: { leaseUntil: new Date(0), updatedAt: new Date() } }
    );
  }

  return { ownerId, acquire, assertOwnershipInSession, release };
}

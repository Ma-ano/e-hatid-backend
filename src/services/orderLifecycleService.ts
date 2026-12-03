import { OrderModel } from "../models/order.js";
import { env } from "../config/env.js";
import { pushNotification } from "./notificationService.js";
import mongoose from 'mongoose';

/**
 * Auto-cancel orders that have stayed in `pending` beyond the configured TTL.
 * Returns the number of orders cancelled this sweep.
 */
export async function sweepExpiredPendingOrders(): Promise<number> {
  const cutoff = new Date(Date.now() - env.orderAutoCancelMinutes * 60 * 1000);
  let cancelled = 0;

  // Claim one pending order at a time with a conditional update. This makes
  // multiple app instances safe and gives us the exact records to notify.
  while (cancelled < 500) {
    const order = await mongoose.connection.transaction(async session => {
      const claimed = await OrderModel.findOneAndUpdate(
      { status: "pending", createdAt: { $lt: cutoff } },
      {
        $set: {
          status: "cancelled",
          cancelledReason: `Auto-cancelled: not accepted within ${env.orderAutoCancelMinutes} minutes`,
        },
      },
      { returnDocument: 'after', sort: { createdAt: 1 }, session },
    )
      .select("_id userId")
      .lean();
      if (!claimed) return null;
      await pushNotification(
        { userId: claimed.userId },
        "Your order was auto-cancelled because the vendor did not accept it in time.",
        "warning",
        String(claimed._id), undefined, session,
      );
      return claimed;
    }, {readPreference:'primary',writeConcern:{w:'majority'},maxCommitTimeMS:10000});
    if (!order) break;
    cancelled += 1;
  }

  return cancelled;
}

let _sweepHandle: NodeJS.Timeout | null = null;
let _sweepRunning = false;

/**
 * Start the background sweep. Idempotent. Runs every N ms (default 60s).
 */
export function startOrderLifecycleSweep(intervalMs = 60_000): void {
  if (_sweepHandle) return;
  const run = async (): Promise<void> => {
    if (_sweepRunning) return;
    _sweepRunning = true;
    try {
      const cancelled = await sweepExpiredPendingOrders();
      if (cancelled > 0) {
        console.log(`[orders] auto-cancel sweep cancelled ${cancelled} pending order(s)`);
      }
    } catch (err) {
      console.error("[orders] auto-cancel sweep error:", err);
    } finally {
      _sweepRunning = false;
    }
  };
  run();
  _sweepHandle = setInterval(run, intervalMs);
}

export function stopOrderLifecycleSweep(): void {
  if (_sweepHandle) {
    clearInterval(_sweepHandle);
    _sweepHandle = null;
  }
}

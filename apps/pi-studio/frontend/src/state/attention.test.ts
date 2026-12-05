import type { Session } from "../models/session";
import { AttentionStore } from "./attention";

function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (!Object.is(actual, expected)) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function makeSession(id: string, updatedAt: string, state = "running"): Session {
  return {
    id,
    name: id,
    projectPath: "D:/CODE/alpha",
    state,
    hasUserMessages: true,
    model: "",
    runtime: "",
    createdAt: updatedAt,
    updatedAt,
  };
}

const start = "2026-12-03T10:00:00.000Z";
const middle = "2026-12-03T11:00:00.000Z";
const end = "2026-12-03T12:00:00.000Z";
const startTime = Date.parse(start);
const endTime = Date.parse(end);
const alpha = makeSession("alpha", start);
const unreadAlpha = { ...alpha, updatedAt: middle };
const erroredAlpha = { ...unreadAlpha, state: "error" };

const seeded = new AttentionStore();
seeded.reconcile([alpha]);
assertEqual(seeded.attentionFor(alpha, false, endTime), "none", "fresh reconcile seeds no attention");
assertEqual(seeded.attentionFor(unreadAlpha, false, endTime), "unread", "activity bump produces unread");
assertEqual(seeded.attentionFor(erroredAlpha, false, endTime), "error", "error activity produces error");
assertEqual(seeded.attentionFor(erroredAlpha, true, endTime), "none", "selected session returns none");
seeded.markViewed(alpha.id, endTime);
assertEqual(seeded.attentionFor(erroredAlpha, false, endTime), "none", "markViewed clears attention");

const retracked = new AttentionStore();
retracked.reconcile([alpha]);
retracked.reconcile([unreadAlpha]);
assertEqual(retracked.attentionFor(unreadAlpha, false, endTime), "unread", "reconcile does not reseed tracked sessions");

const dropped = new AttentionStore();
dropped.reconcile([alpha]);
dropped.reconcile([]);
dropped.reconcile([unreadAlpha]);
assertEqual(dropped.attentionFor(unreadAlpha, false, endTime), "none", "reconcile drops deleted sessions");

const untracked = new AttentionStore();
assertEqual(untracked.attentionFor(alpha, false, endTime), "none", "untracked session is read");

const notifying = new AttentionStore();
let notifications = 0;
const unsubscribe = notifying.subscribe(() => {
  notifications += 1;
});
notifying.reconcile([alpha]);
notifying.reconcile([alpha]);
assertEqual(notifications, 1, "reconcile notifies only for changes");
notifying.markViewed(alpha.id, startTime);
assertEqual(notifications, 1, "markViewed ignores the same timestamp");
notifying.markViewed(alpha.id, endTime);
notifying.markViewed(alpha.id, endTime);
assertEqual(notifications, 2, "markViewed notifies only for changes");
notifying.reconcile([]);
assertEqual(notifications, 3, "reconcile notifies when sessions are dropped");
unsubscribe();
notifying.reconcile([alpha]);
assertEqual(notifications, 3, "unsubscribe removes the listener");

console.log("attention state tests passed");

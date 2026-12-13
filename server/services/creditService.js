import User from "../models/User.js";

// Stage 4 credit accounting without MongoDB transactions.
//
// The local Docker MongoDB (mongo:8.0, standalone) is a single node, not a
// replica set, so multi-document transactions are unavailable. Credit
// safety therefore comes from atomic single-document operations plus a
// compensating refund:
//
//   reserveCredits  - conditional atomic decrement. The `credits >= cost`
//                     predicate is evaluated by the server as part of the
//                     update, so concurrent requests cannot both spend the
//                     same credit (the old check-then-deduct race).
//   refundCreditsWithOutcome - ONE compensating $inc attempt, reporting
//                     whether it provably applied. A thrown Mongo error is
//                     ambiguous (the $inc may have applied before a timeout
//                     or connection error), so it is never blindly retried:
//                     only outcomes that PROVE the $inc never reached the
//                     server are classified 'not_applied' and may be
//                     re-attempted by a later recovery. Everything else is
//                     'unknown' and must be left for manual reconciliation.

// Errors that prove an operation was never sent to MongoDB: server
// selection / not-connected failures happen before dispatch, Mongoose
// buffering timeouts reject without sending, and CastErrors are raised
// client-side. Any other thrown error (e.g. a network timeout awaiting
// the write response) is ambiguous and classified 'unknown'.
const PRE_SEND_ERROR_NAMES = new Set([
  "MongoServerSelectionError",
  "MongoNotConnectedError",
  "CastError",
]);

const isProvablyNotSent = (error) => {
  if (!error) return false;
  if (PRE_SEND_ERROR_NAMES.has(error.name)) return true;
  return /buffering timed out/i.test(error.message || "");
};

// Atomically deduct `cost` credits iff the balance covers it.
// Returns the updated user, or null when the balance is insufficient (or the
// user no longer exists). Throws on database errors so callers never mistake
// a failed deduction for a successful one.
export const reserveCredits = (userId, cost) =>
  User.findOneAndUpdate(
    { _id: userId, credits: { $gte: cost } },
    { $inc: { credits: -cost } },
    { new: true }
  );

// Single compensating-refund attempt. The update result is checked so a
// refund that matches no user is a failure, not a silent no-op.
export const refundCreditsOnce = async (userId, cost) => {
  const updated = await User.findOneAndUpdate(
    { _id: userId },
    { $inc: { credits: cost } },
    { new: true }
  );
  return updated !== null;
};

// One refund attempt with an explicit outcome:
//   'applied'     - the $inc was applied (updated document returned)
//   'not_applied' - provably did not apply: either no document matched, or
//                   the error proves the operation was never sent. ONLY
//                   this (and 'none' before any attempt) may be retried.
//   'unknown'     - ambiguous: the $inc may have applied and the response
//                   was lost. Callers must NOT issue another $inc for the
//                   same reservation; persist the unresolved state.
export const refundCreditsWithOutcome = async (userId, cost) => {
  try {
    const updated = await User.findOneAndUpdate(
      { _id: userId },
      { $inc: { credits: cost } },
      { new: true }
    );
    return updated !== null
      ? { outcome: "applied" }
      : { outcome: "not_applied" };
  } catch (error) {
    return isProvablyNotSent(error)
      ? { outcome: "not_applied", errorName: error.name }
      : { outcome: "unknown", errorName: error.name };
  }
};

// Legacy boolean wrapper: true only when the refund provably applied.
export const refundCredits = async (userId, cost) =>
  (await refundCreditsWithOutcome(userId, cost)).outcome === "applied";

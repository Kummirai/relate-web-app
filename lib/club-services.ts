/**
 * The one rule the club-services routes still apply on the way in.
 *
 * The board lives in Supabase: 20260417_club_services.sql owns the types, the
 * statuses, the deliverable rules and the whole state machine, so the phone and the
 * web console cannot disagree about what a valid listing is. A due date is left here
 * because the routes must tell an absent field apart from an unreadable one.
 */

/**
 * Accepts "YYYY-MM-DD" or any Date-parsable string; returns null for empty
 * or invalid input so a bad date never blocks posting.
 */
export function parseDueDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

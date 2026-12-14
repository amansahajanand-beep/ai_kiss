/**
 * The core rule, pure (no database, no clock): how many generations may this user make today?
 *
 *  user    { first_seen_date: "YYYY-MM-DD", legacy?: boolean }
 *  policy  the rule that applies to the user's country (or the DEFAULT rule), or null
 *  today   "YYYY-MM-DD" in the quota time zone
 *  fallbackLimit  number | null (unlimited): used for new users when no rule applies
 *  legacyLimit    number | null: the flat limit of users that existed before the quota system
 *
 * Returns { limit: number|null, phase, day }.  limit null = unlimited.
 *  phase: "onboarding" (inside the schedule) | "ongoing" (after it) | "unlimited" | "standard" (flat limit)
 */
export function daysBetween(fromDate, toDate) {
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  return Math.round((b - a) / 86400000);
}

const unlimited = (day) => ({ limit: null, phase: "unlimited", day });

export function computeEntitlement(user, policy, today, fallbackLimit = null, legacyLimit = null) {
  const day = user?.first_seen_date ? Math.max(1, daysBetween(user.first_seen_date, today) + 1) : 1;

  if (user?.legacy) return legacyLimit === null ? unlimited(day) : { limit: legacyLimit, phase: "standard", day };

  const days = policy?.enabled && Array.isArray(policy.day_limits) && policy.day_limits.length ? policy.day_limits : null;
  if (!days) return fallbackLimit === null ? unlimited(day) : { limit: fallbackLimit, phase: "standard", day };

  if (day <= days.length) {
    const limit = days[day - 1] ?? null;
    return limit === null ? unlimited(day) : { limit, phase: "onboarding", day };
  }
  const after = policy.after_limit === undefined ? (days[days.length - 1] ?? null) : policy.after_limit;
  return after === null ? unlimited(day) : { limit: after, phase: "ongoing", day };
}

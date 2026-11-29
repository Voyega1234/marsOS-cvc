/**
 * Who may use the Website Builder module.
 *
 * One predicate, used by the sidebar item, the module layout, every page and every API route
 * of the module. Whoever it refuses gets no menu item and no data.
 *
 * Rule: every signed-in team member except the role CLIENT. The module holds customer
 * company knowledge, WordPress credentials and unpublished designs, so a CLIENT account must
 * never get in through the staff routes. Clients see a design only through a private preview
 * link, which does not use this predicate.
 *
 * The check is by role only. The email domain is enforced one level up, at login
 * (`src/lib/login-policy.ts`): every role other than CLIENT signs in with Google and a
 * company address.
 */
export function canUseWebsiteBuilder(role: string | null | undefined): boolean {
  const value = role?.trim();
  if (!value) return false;
  return value.toUpperCase() !== "CLIENT";
}

/**
 * Sensitive actions inside the module: module settings, deleting a customer, revoking a
 * WordPress connection that someone else created.
 */
export function isWebsiteBuilderAdmin(role: string | null | undefined): boolean {
  return role === "ADMIN";
}

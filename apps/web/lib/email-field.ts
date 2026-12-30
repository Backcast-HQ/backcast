import { z } from "zod";

/**
 * An email address typed into a form, trimmed and lowercase. Checked before it's lowercased: some
 * characters outside ASCII become ASCII letters then (the Kelvin sign becomes "k"), and would pass for
 * somebody else's address.
 */
export const EmailField = z.string().trim().max(320).pipe(z.email()).pipe(z.string().toLowerCase());

// Outgoing email: the SMTP sender in `@backcast/core/email`, which the worker shares. Kept as the
// web app's own server-only entry, so no client component can pull it in.
import "server-only";

export { canSendEmail, sendEmail } from "@backcast/core/email";

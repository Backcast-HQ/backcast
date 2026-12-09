import { getAuth } from "../../../../lib/auth.ts";

// Better Auth's endpoints under /api/auth, such as session and sign-out. Password sign-in and
// sign-up answer 404 here: they go through the throttled forms in app/(auth)/actions.ts.
const handle = (request: Request): Promise<Response> => getAuth().handler(request);

export const GET = handle;
export const POST = handle;

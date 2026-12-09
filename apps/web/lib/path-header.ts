/**
 * The request header proxy.ts sets to the page asked for (path and query). It overwrites any value
 * the client sent, and requireUser only uses it as a `next` that safeNext checks again.
 */
export const PATH_HEADER = "x-backcast-path";

// The http the worker hands connector code as `ctx.http` (ADR 0040): undici's own fetch through a
// guarded pool, so a connector reaches public addresses only, plus any a self-hoster lists in
// BACKCAST_EGRESS_ALLOW, and never a cloud metadata address. Never the global fetch.
import { guardedHttp } from "@backcast/connectors-sdk/egress";

export const connectorHttp = guardedHttp();

export { ensureRoles, APP_ROLE, SYSTEM_ROLE } from "./roles.ts";
export {
  loadMigrations,
  migrateDown,
  migrateUp,
  MIGRATIONS_DIR,
  type Migration,
} from "./migrate.ts";
export * from "./schema/index.ts";
export {
  connect,
  ping,
  postgresError,
  TenantDatabase,
  type Connection,
  type Database,
  type ScopedTx,
} from "./tenant.ts";
export * from "./secrets/index.ts";
export {
  addMember,
  createBrand,
  createWorkspace,
  getBrand,
  getLeadEvents,
  listBrands,
  NotAMemberError,
  setLeadEvents,
  updateBrand,
  SlugTakenError,
  withMember,
  workspaceExists,
  workspacesForUser,
  type BrandChanges,
  type BrandSummary,
  type MemberWorkspace,
  type NewBrand,
  type NewWorkspace,
} from "./members.ts";
export {
  getPurchaseActions,
  MAX_PURCHASE_ACTIONS,
  PURCHASE_ACTION_PROVIDERS,
  setPurchaseActions,
  type PurchaseAction,
  type SetPurchaseActionsResult,
} from "./purchase-actions.ts";
export {
  listBrandConnections,
  batches,
  removeConnection,
  saveConnection,
  setConnectionSwitches,
  type BrandConnection,
  type RemovedConnection,
  type NewConnection,
  type ConnectionSwitches,
  type StreamHealth,
} from "./brand-connections.ts";
export {
  getLogin,
  linkedLogins,
  holdLogin,
  linkLogin,
  markLoginReauth,
  recordLinkFailure,
  recordLinkOk,
  saveLogin,
  type LinkedLogin,
  type LoginSummary,
  type NewLogin,
} from "./logins.ts";
export {
  defineJob,
  installJobs,
  jobQueue,
  jobs,
  JOBS_SCHEMA,
  createSyncQueue,
  createShopRedactQueue,
  sendShopRedaction,
  queueSync,
  sendJob,
  workJob,
  type JobDefinition,
  type JobPayloadShape,
  type JobQueueOptions,
} from "./jobs.ts";
export {
  createApiKey,
  hashSecret,
  listApiKeys,
  parseApiKey,
  revokeApiKey,
  type ApiKeySummary,
  type NewApiKey,
} from "./api-keys.ts";
export { QUERY_LOG_DAYS, recordQuery, type QueryLogEntry } from "./query-logs.ts";
export {
  addPlatformApp,
  listPlatformApps,
  openPlatformApp,
  removePlatformApp,
  updatePlatformApp,
  type NewPlatformApp,
  type PlatformApp,
} from "./platform-apps.ts";
export {
  advisoryLock,
  SIGN_UP_LOCK_KEY,
  type AdvisoryLock,
  type AdvisoryLockOptions,
  type HeldLock,
} from "./locks.ts";
export {
  systemDatabase,
  type ApiKeyIdentity,
  type DueSync,
  type DueSyncOptions,
  type FxRateRow,
  type SystemDatabase,
  type AcceptOutcome,
  type InvitationView,
} from "./system.ts";
export {
  AlreadyMemberError,
  createInvitation,
  hashInvitationToken,
  INVITATION_DAYS,
  LastOwnerError,
  listInvitations,
  listMembers,
  memberRole,
  removeMember,
  revokeInvitation,
  setMemberRole,
  type Member,
  type OpenInvitation,
  invitationsSince,
  setInvitationEmailed,
} from "./team.ts";
export {
  PASTED_SHOPIFY_APP,
  eraseShopifyLogins,
  judgeShopifyLogins,
  shopifyLoginsFor,
  recordShopRedaction,
  shopRedaction,
  finishShopRedaction,
  type ShopRedactionRequest,
  type ShopLogin,
  SHOP_DOMAIN,
  type ShopRedaction,
} from "./shop-redact.ts";

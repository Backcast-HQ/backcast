import { aiConversations, aiDrafts, aiMessages, aiSettings, aiUsage } from "./ai.ts";
import { apiKeys } from "./api-keys.ts";
import { accounts, sessions, verifications } from "./auth.ts";
import {
  connectionLogins,
  connections,
  loginCredentials,
  logins,
  syncState,
} from "./connections.ts";
import { connectionAlertEmails, connectionAlerts } from "./connection-alerts.ts";
import {
  effortLinks,
  efforts,
  engagements,
  targetChanges,
  targetVersions,
  targets,
} from "./goals.ts";
import { customDimensions } from "./fields.ts";
import { lookupChanges, lookupEntries, lookupTables } from "./lookups.ts";
import { brandNoteChanges, brandNotes } from "./notes.ts";
import { connectionFieldPicks, pickedDaily, pickedRecordFields } from "./field-picks.ts";
import { customMetricChanges, customMetrics } from "./custom-metrics.ts";
import { invitationBrands, invitations } from "./invitations.ts";
import { platformApps } from "./platform-apps.ts";
import { hiddenConnectors } from "./hidden-connectors.ts";
import { brandLeadActions } from "./lead-actions.ts";
import { brandPurchaseActions } from "./purchase-actions.ts";
import { operateAsSessions } from "./operate-as.ts";
import { shareLinks } from "./share-links.ts";
import { shopifyRedactions } from "./shopify-redactions.ts";
import { pseudonymErasures } from "./pseudonym-erasures.ts";
import { workspaceKeys } from "./keys.ts";
import { queryLogs } from "./query-logs.ts";
import { syncRuns } from "./sync-runs.ts";
import { auditEvents } from "./audit-events.ts";
import { outsideRecipients, pluginEmails } from "./plugin-emails.ts";
import { rateLimits } from "./rate-limits.ts";
import { releaseCheck } from "./release-check.ts";
import { heldSignIns } from "./held-sign-ins.ts";
import { passwordResets } from "./password-resets.ts";
import { setupCode } from "./setup-code.ts";
import { membershipDepartures, ssoDomains, ssoProviders, ssoRequests } from "./sso.ts";
import { sessionHandoffs, workspaceSessions } from "./workspace-sessions.ts";
import { workspaceDeletions } from "./workspace-deletions.ts";
import { rawLiveIdListings, rawLiveIds, rawRecords } from "./raw.ts";
import { reports, reportTemplates, reportVersions } from "./reports.ts";
import {
  adCampaignDaily,
  adCampaigns,
  adConversionActionDaily,
  adConversionActions,
  customDaily,
  fxRates,
  merchantPerformanceDaily,
  merchantProductDaily,
  merchantProducts,
  shopifyOrders,
  shopifySales,
  emailCampaignDaily,
  emailCampaigns,
  emailFlowDaily,
  emailFlows,
  crmContactDaily,
  crmDeals,
  crmPipelines,
  subscriptions,
  subscriptionProducts,
  subscriptionCharges,
  subscriptionSnapshot,
  searchDeviceDaily,
  searchQueryDaily,
  webCampaignDaily,
  webDeviceDaily,
  webEventDaily,
  webGeoDaily,
  webItemDaily,
  webKeyEventDaily,
  webLandingPageDaily,
  webPageDaily,
  webSessionsDaily,
  adGroups,
  ads,
  adKeywords,
  adGroupDaily,
  adDaily,
  adDeviceDaily,
  adKeywordDaily,
  adSearchTermDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adSearchShareDaily,
  webUsersDaily,
  webUsersMonthly,
  webUsersWeekly,
  adReach,
  socialAccounts,
  socialPosts,
  socialAccountDaily,
  socialPostDaily,
  socialAccountSnapshot,
  socialTrafficDaily,
  socialReach,
  socialPostSnapshot,
  adChangeEvents,
  adSettingsSnapshot,
  rankKeywords,
  rankKeywordDaily,
  seoDomainMonthly,
  seoBacklinksMonthly,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  callDaily,
  formSubmissionDaily,
  callTrackers,
  affiliateActionDaily,
  affiliateClickDaily,
  affiliatePartners,
} from "./wh.ts";
import { brandLogos, brands, membershipBrands, memberships, users, workspaces } from "./tenancy.ts";

export * from "./ai.ts";
export * from "./auth.ts";
export * from "./held-sign-ins.ts";
export * from "./password-resets.ts";
export * from "./api-keys.ts";
export * from "./connections.ts";
export * from "./fields.ts";
export * from "./lookups.ts";
export * from "./notes.ts";
export * from "./field-picks.ts";
export * from "./custom-metrics.ts";
export * from "./connection-alerts.ts";
export * from "./goals.ts";
export * from "./invitations.ts";
export * from "./platform-apps.ts";
export * from "./hidden-connectors.ts";
export * from "./purchase-actions.ts";
export * from "./lead-actions.ts";
export * from "./operate-as.ts";
export * from "./share-links.ts";
export * from "./shopify-redactions.ts";
export * from "./pseudonym-erasures.ts";
export * from "./keys.ts";
export * from "./query-logs.ts";
export * from "./sync-runs.ts";
export * from "./audit-events.ts";
export * from "./plugin-emails.ts";
export * from "./rate-limits.ts";
export * from "./release-check.ts";
export * from "./setup-code.ts";
export * from "./workspace-deletions.ts";
export * from "./workspace-sessions.ts";
export * from "./sso.ts";
export * from "./raw.ts";
export * from "./reports.ts";
export * from "./wh.ts";
export * from "./tenancy.ts";

/** Every Drizzle table the migrations create, for the drift test. */
export const allTables = {
  aiSettings,
  aiConversations,
  aiMessages,
  aiUsage,
  aiDrafts,
  workspaces,
  workspaceDeletions,
  users,
  memberships,
  brands,
  brandLogos,
  membershipBrands,
  invitationBrands,
  workspaceKeys,
  apiKeys,
  shareLinks,
  operateAsSessions,
  workspaceSessions,
  sessionHandoffs,
  ssoProviders,
  ssoDomains,
  ssoRequests,
  membershipDepartures,
  sessions,
  accounts,
  verifications,
  connections,
  syncState,
  logins,
  loginCredentials,
  connectionLogins,
  rawRecords,
  rawLiveIdListings,
  rawLiveIds,
  fxRates,
  adCampaigns,
  adCampaignDaily,
  adConversionActions,
  adConversionActionDaily,
  adGroups,
  ads,
  adKeywords,
  adGroupDaily,
  adDaily,
  adDeviceDaily,
  adKeywordDaily,
  adSearchTermDaily,
  adDetailActionDaily,
  adDeviceActionDaily,
  adSearchShareDaily,
  adReach,
  socialAccounts,
  socialPosts,
  socialAccountDaily,
  socialPostDaily,
  socialAccountSnapshot,
  socialTrafficDaily,
  socialReach,
  socialPostSnapshot,
  adChangeEvents,
  adSettingsSnapshot,
  rankKeywords,
  rankKeywordDaily,
  seoDomainMonthly,
  seoBacklinksMonthly,
  reviewDaily,
  reviewProductDaily,
  reviewProducts,
  callDaily,
  formSubmissionDaily,
  callTrackers,
  affiliateActionDaily,
  affiliateClickDaily,
  affiliatePartners,
  shopifySales,
  shopifyOrders,
  webKeyEventDaily,
  webGeoDaily,
  webCampaignDaily,
  webDeviceDaily,
  webLandingPageDaily,
  webPageDaily,
  webEventDaily,
  webItemDaily,
  webUsersDaily,
  webUsersWeekly,
  webUsersMonthly,
  webSessionsDaily,
  searchDeviceDaily,
  searchQueryDaily,
  emailCampaigns,
  emailFlows,
  emailCampaignDaily,
  emailFlowDaily,
  customDaily,
  merchantProducts,
  merchantPerformanceDaily,
  merchantProductDaily,
  crmContactDaily,
  crmDeals,
  crmPipelines,
  subscriptions,
  subscriptionProducts,
  subscriptionCharges,
  subscriptionSnapshot,
  engagements,
  efforts,
  effortLinks,
  targets,
  targetVersions,
  targetChanges,
  queryLogs,
  syncRuns,
  auditEvents,
  outsideRecipients,
  pluginEmails,
  rateLimits,
  releaseCheck,
  heldSignIns,
  passwordResets,
  setupCode,
  invitations,
  platformApps,
  hiddenConnectors,
  shopifyRedactions,
  pseudonymErasures,
  brandPurchaseActions,
  brandLeadActions,
  customDimensions,
  lookupTables,
  lookupEntries,
  lookupChanges,
  brandNotes,
  brandNoteChanges,
  connectionFieldPicks,
  pickedDaily,
  pickedRecordFields,
  customMetrics,
  customMetricChanges,
  connectionAlerts,
  connectionAlertEmails,
  reports,
  reportTemplates,
  reportVersions,
};

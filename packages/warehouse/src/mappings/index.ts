// Every stream's wh mapping, by provider. A connector's mapping ships in the same PR as its stream.
import { adChangeEvents, socialPosts, socialPostSnapshot } from "@backcast/db";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import {
  loadWhGroups,
  type LoadWhGroupsOptions,
  type WhGroupMapping,
  type WhGroupTable,
} from "../groups.ts";
import type { WhDailyTable, LoadWhOptions, WhMapping, WhPeriod } from "../wh.ts";
import { loadWh } from "../wh.ts";
import {
  ga4Campaigns,
  ga4Devices,
  ga4Events,
  ga4Geo,
  ga4Items,
  ga4KeyEvents,
  ga4LandingPages,
  ga4Pages,
  ga4Sessions,
  ga4UsersDaily,
  ga4UsersMonthly,
  ga4UsersWeekly,
} from "./ga4.ts";
import {
  googleAdGroups,
  googleAds,
  googleCampaignPerformance,
  googleConversionActions,
  googleDevices,
  googleAdGroupActions,
  googleKeywords,
  googleSearchShare,
  googleSearchTerms,
  googleReachMonthly,
  googleReachWeekly,
} from "./google-ads.ts";
import {
  googleChangeLog,
  googleSettingsSnapshot,
  linkedinSettingsSnapshot,
  metaChangeLog,
  metaSettingsSnapshot,
  microsoftSettingsSnapshot,
  pinterestSettingsSnapshot,
  amazonSettingsSnapshot,
  criteoSettingsSnapshot,
  redditSettingsSnapshot,
  snapchatSettingsSnapshot,
  tiktokSettingsSnapshot,
} from "./ad-changes.ts";
import { gscDevices, gscQueries } from "./gsc.ts";
import { klaviyoCampaigns, klaviyoFlows } from "./klaviyo.ts";
import { omnisendAutomations, omnisendCampaigns } from "./omnisend.ts";
import { attentiveCampaigns, attentiveJourneys } from "./attentive.ts";
import { hubspotContacts, hubspotDeals, hubspotEmails } from "./hubspot.ts";
import { mailchimpCampaigns } from "./mailchimp.ts";
import { shopifyOrderRows, shopifySaleLines } from "./shopify.ts";
import { merchantPerformance, merchantProductsDaily } from "./merchant-center.ts";
import {
  youtubeChannelDaily,
  youtubeChannelSnapshot,
  youtubeTrafficDaily,
  youtubeVideoDaily,
} from "./youtube.ts";
import {
  metaAdActions,
  metaAds,
  metaAdSets,
  metaCampaignActions,
  metaCampaignInsights,
  metaDeviceActions,
  metaDevices,
  metaReachMonthly,
  metaReachWeekly,
} from "./meta-ads.ts";
import { sheetsTableDaily } from "./sheets.ts";
import {
  choozleAdGroupActions,
  choozleAdGroups,
  choozleCampaignActions,
  choozleCampaignReport,
} from "./choozle.ts";
import {
  criteoAdGroupActions,
  criteoAdGroups,
  criteoCampaignActions,
  criteoCampaignReport,
} from "./criteo.ts";
import { adrollCampaignActions, adrollCampaignReport } from "./adroll.ts";
import { mntnCampaignPerformance } from "./mntn.ts";
import { rechargeCharges, rechargeSnapshot, rechargeSubscriptions } from "./recharge.ts";
import { skioSnapshot, skioSubscriptions } from "./skio.ts";
import {
  facebookPageDaily,
  facebookPageFollowers,
  facebookReachDay,
  facebookReachDays28,
  facebookReachWeek,
  facebookPostSnapshots,
} from "./facebook-pages.ts";
import {
  instagramAccountDaily,
  instagramAccountSnapshot,
  instagramPostSnapshots,
  instagramReachDay,
  instagramReachMonth,
  instagramReachWeek,
} from "./instagram.ts";
import {
  linkedinCampaignActions,
  linkedinCampaignReport,
  linkedinCreativeActions,
  linkedinCreativeReport,
  linkedinReachMonthly,
  linkedinReachWeekly,
} from "./linkedin-ads.ts";
import {
  linkedinPageDaily,
  linkedinPageFollowers,
  linkedinPostSnapshots,
} from "./linkedin-pages.ts";
import { pinterestProfileDaily, pinterestProfileFollowers } from "./pinterest.ts";
import { tiktokAccountDaily, tiktokAccountFollowers, tiktokReachDay } from "./tiktok.ts";
import { callrailCalls, callrailForms } from "./callrail.ts";
import { impactActions } from "./affiliate.ts";
import {
  judgeMeReviewProductsDaily,
  judgeMeReviewsDaily,
  okendoReviewProductsDaily,
  okendoReviewsDaily,
  yotpoReviewProductsDaily,
  yotpoReviewsDaily,
} from "./reviews.ts";
import {
  semrushBacklinksMonthly,
  semrushDomainMonthly,
  semrushPositionTracking,
} from "./semrush.ts";
import {
  pinterestAdActions,
  pinterestAdGroups,
  pinterestAds,
  pinterestCampaignActions,
  pinterestCampaignReport,
} from "./pinterest-ads.ts";
import {
  redditAdActions,
  redditAdGroups,
  redditAds,
  redditCampaignActions,
  redditCampaignReport,
} from "./reddit-ads.ts";
import {
  snapchatAdActions,
  snapchatAdSquads,
  snapchatAds,
  snapchatCampaignActions,
  snapchatCampaignReport,
} from "./snapchat-ads.ts";
import {
  tiktokAdActions,
  tiktokAdGroups,
  tiktokAds,
  tiktokCampaignActions,
  tiktokCampaignReport,
  tiktokReachMonthly,
  tiktokReachWeekly,
} from "./tiktok-ads.ts";
import {
  microsoftAdGroups,
  microsoftCampaignPerformance,
  microsoftConversionGoals,
  microsoftKeywords,
  microsoftSearchTerms,
} from "./microsoft-ads.ts";
import {
  amazonAdGroups,
  amazonCampaignActions,
  amazonCampaignReport,
  amazonKeywords,
  amazonSearchTerms,
} from "./amazon-ads.ts";
export { csvTableDaily } from "./csv.ts";
export { httpTableDaily } from "./http.ts";
export {
  changeEventRecord,
  changeLogMapping,
  compareSettings,
  googleChangeLog,
  googleSettingsSnapshot,
  linkedinSettingsSnapshot,
  metaChangeLog,
  metaSettingsSnapshot,
  microsoftSettingsSnapshot,
  pinterestSettingsSnapshot,
  amazonSettingsSnapshot,
  criteoSettingsSnapshot,
  redditSettingsSnapshot,
  snapchatSettingsSnapshot,
  settingsSnapshotMapping,
  settingsSnapshotRow,
  tiktokSettingsSnapshot,
} from "./ad-changes.ts";
import { csvTableDaily } from "./csv.ts";
import { httpTableDaily } from "./http.ts";

export {
  CUSTOM_METRIC_MAX,
  customMetricKeys,
  customMetricSlug,
  sheetsTableDaily,
  tableDaily,
} from "./sheets.ts";

export {
  campaignDaily,
  deviceDaily,
  eventsDaily,
  ga4Campaigns,
  ga4Devices,
  ga4Events,
  ga4Geo,
  ga4Items,
  ga4KeyEvents,
  ga4LandingPages,
  ga4Pages,
  ga4Sessions,
  ga4UsersDaily,
  ga4UsersMonthly,
  ga4UsersWeekly,
  geoDaily,
  itemsDaily,
  keyEventsDaily,
  landingPageDaily,
  pageDaily,
  sessionsByChannelDaily,
  usersByPeriod,
} from "./ga4.ts";
export { GSC_TZ, gscDevices, gscQueries, searchByDeviceDaily, searchByQueryDaily } from "./gsc.ts";
export { orderRow, saleLine, shopifyOrderRows, shopifySaleLines } from "./shopify.ts";
export { campaignSendsDaily, flowSendsDaily, klaviyoCampaigns, klaviyoFlows } from "./klaviyo.ts";
export {
  omnisendAutomationDay,
  omnisendAutomations,
  omnisendCampaignDay,
  omnisendCampaigns,
} from "./omnisend.ts";
export { attentiveCampaigns, attentiveJourneys, attentiveMessageDay } from "./attentive.ts";
export {
  contactsDaily,
  dealRecord,
  hubspotContacts,
  hubspotDeals,
  hubspotEmails,
  marketingEmailsDaily,
} from "./hubspot.ts";
export { MAILCHIMP_ORDERS, mailchimpCampaignDaily, mailchimpCampaigns } from "./mailchimp.ts";
export {
  adDailyRow,
  adGroupDailyRow,
  campaignPerformanceDaily,
  conversionActionDaily,
  adGroupActionDailyRow,
  deviceDailyRow,
  googleAdGroupActions,
  googleAdGroups,
  googleAds,
  googleCampaignPerformance,
  googleConversionActions,
  googleDevices,
  googleKeywords,
  googleSearchShare,
  googleSearchTerms,
  keywordDailyRow,
  searchShareDailyRow,
  searchTermDailyRow,
  googleReachMonthly,
  googleReachWeekly,
} from "./google-ads.ts";
export {
  merchantPerformance,
  merchantProductsDaily,
  merchantPerformanceRow,
  merchantProductRow,
} from "./merchant-center.ts";
export {
  channelDaily,
  channelSnapshot,
  trafficDaily,
  videoDaily,
  youtubeChannelDaily,
  youtubeChannelSnapshot,
  youtubeTrafficDaily,
  youtubeVideoDaily,
} from "./youtube.ts";
export {
  adActionsDaily,
  adInsightsDaily,
  adSetInsightsDaily,
  campaignActionsDaily,
  campaignInsightsDaily,
  deviceActionsDaily,
  deviceInsightsDaily,
  metaActionCategory,
  metaAdActions,
  metaAds,
  metaAdSets,
  metaCampaignActions,
  metaCampaignInsights,
  metaDeviceActions,
  metaDevices,
  metaReachMonthly,
  metaReachWeekly,
} from "./meta-ads.ts";
export {
  choozleActionCategory,
  choozleActionName,
  choozleAdGroupActions,
  choozleAdGroupActionsDaily,
  choozleAdGroupReportDaily,
  choozleAdGroups,
  choozleCampaignActions,
  choozleCampaignActionsDaily,
  choozleCampaignReport,
  choozleCampaignReportDaily,
} from "./choozle.ts";
export {
  criteoActionCategory,
  criteoActionName,
  criteoAdGroupActions,
  criteoAdGroupActionsDaily,
  criteoAdGroupReportDaily,
  criteoAdGroups,
  criteoCampaignActions,
  criteoCampaignActionsDaily,
  criteoCampaignReport,
  criteoCampaignReportDaily,
} from "./criteo.ts";
export {
  adrollActionCategory,
  adrollActionName,
  adrollCampaignActions,
  adrollCampaignActionsDaily,
  adrollCampaignReport,
  adrollCampaignReportDaily,
} from "./adroll.ts";
export {
  linkedinActionCategory,
  linkedinActionName,
  linkedinCampaignActions,
  linkedinCampaignActionsDaily,
  linkedinCampaignReport,
  linkedinCampaignReportDaily,
  linkedinCreativeActions,
  linkedinCreativeActionsDaily,
  linkedinCreativeReport,
  linkedinCreativeReportDaily,
  linkedinReachMonthly,
  linkedinReachWeekly,
} from "./linkedin-ads.ts";
export {
  pinterestActionCategory,
  pinterestActionName,
  pinterestAdActions,
  pinterestAdActionsDaily,
  pinterestAdGroupReportDaily,
  pinterestAdGroups,
  pinterestAdReportDaily,
  pinterestAds,
  pinterestCampaignActions,
  pinterestCampaignActionsDaily,
  pinterestCampaignReport,
  pinterestCampaignReportDaily,
} from "./pinterest-ads.ts";
export {
  redditActionCategory,
  redditActionName,
  redditAdActions,
  redditAdActionsDaily,
  redditAdGroupReportDaily,
  redditAdGroups,
  redditAdReportDaily,
  redditAds,
  redditCampaignActions,
  redditCampaignActionsDaily,
  redditCampaignReport,
  redditCampaignReportDaily,
} from "./reddit-ads.ts";
export {
  snapchatActionCategory,
  snapchatActionName,
  snapchatAdActions,
  snapchatAdActionsDaily,
  snapchatAdReportDaily,
  snapchatAds,
  snapchatAdSquadReportDaily,
  snapchatAdSquads,
  snapchatCampaignActions,
  snapchatCampaignActionsDaily,
  snapchatCampaignReport,
  snapchatCampaignReportDaily,
} from "./snapchat-ads.ts";
export {
  tiktokActionCategory,
  tiktokActionName,
  tiktokAdActions,
  tiktokAdActionsDaily,
  tiktokAdGroupReportDaily,
  tiktokAdGroups,
  tiktokAdReportDaily,
  tiktokAds,
  tiktokCampaignActions,
  tiktokCampaignActionsDaily,
  tiktokCampaignReport,
  tiktokCampaignReportDaily,
  tiktokReachMonthly,
  tiktokReachWeekly,
} from "./tiktok-ads.ts";
export {
  microsoftAdGroupDaily,
  microsoftAdGroups,
  microsoftCampaignPerformance,
  microsoftCampaignPerformanceDaily,
  microsoftConversionGoalDaily,
  microsoftConversionGoals,
  microsoftKeywordDaily,
  microsoftKeywords,
  microsoftSearchTermDaily,
  microsoftSearchTerms,
} from "./microsoft-ads.ts";
export {
  amazonActionCategory,
  amazonActionName,
  amazonAdGroupReportDaily,
  amazonAdGroups,
  amazonCampaignActions,
  amazonCampaignActionsDaily,
  amazonCampaignReport,
  amazonCampaignReportDaily,
  amazonKeywordDaily,
  amazonKeywords,
  amazonSearchTermDaily,
  amazonSearchTerms,
} from "./amazon-ads.ts";
export { mntnCampaignPerformance, mntnCampaignPerformanceDaily } from "./mntn.ts";
export {
  facebookPageDaily,
  facebookPageFollowers,
  facebookReachDay,
  facebookReachDays28,
  facebookReachWeek,
  facebookFollowersDay,
  facebookPageDay,
  facebookPostSnapshots,
  metaPost,
} from "./facebook-pages.ts";
export {
  instagramAccountDaily,
  instagramAccountSnapshot,
  instagramDay,
  instagramPostSnapshots,
  instagramReachDay,
  instagramReachMonth,
  instagramReachWeek,
  instagramSnapshot,
} from "./instagram.ts";
export {
  linkedinPageDaily,
  linkedinPageDay,
  linkedinPageFollowers,
  linkedinPageFollowersSnapshot,
  linkedinPost,
  linkedinPostSnapshots,
} from "./linkedin-pages.ts";
export { socialReachMapping, socialReachRow } from "./social-reach.ts";
export {
  pinterestFollowersDay,
  pinterestProfileDaily,
  pinterestProfileDay,
  pinterestProfileFollowers,
} from "./pinterest.ts";
export {
  tiktokAccountDaily,
  tiktokAccountDay,
  tiktokAccountFollowers,
  tiktokFollowersDay,
  tiktokPost,
  tiktokReachDay,
} from "./tiktok.ts";
export {
  chargeRecord,
  rechargeCharges,
  rechargeSnapshot,
  rechargeSubscriptions,
  subscriptionRecord,
  subscriptionSnapshotRow,
} from "./recharge.ts";
export { skioSnapshot, skioSubscriptionRecord, skioSubscriptions } from "./skio.ts";
export { postSnapshot, postSnapshotMapping, type PostSnapshot } from "./social-post-snapshot.ts";
export {
  semrushBacklinksMonth,
  semrushBacklinksMonthly,
  semrushDomainMonth,
  semrushDomainMonthly,
  semrushKeywordDay,
  semrushPositionTracking,
  type SemrushBacklinksMonth,
  type SemrushDomainMonth,
  type SemrushKeywordDay,
} from "./semrush.ts";
export {
  judgeMeReviewProductsDaily,
  judgeMeReviewsDaily,
  okendoReviewProductsDaily,
  okendoReviewsDaily,
  reviewDay,
  reviewProductDay,
  type ReviewDay,
  type ReviewProductDay,
  yotpoReviewProductsDaily,
  yotpoReviewsDaily,
} from "./reviews.ts";
export {
  callDay,
  callrailCalls,
  callrailForms,
  formSubmissionDay,
  type CallDay,
  type FormSubmissionDay,
} from "./callrail.ts";
export { affiliateActionDay, impactActions, type AffiliateActionDay } from "./affiliate.ts";

/** Loads one window of a stream through its mapping; the mapping's own types stay inside. */
export type WindowLoader = (
  opts: Omit<LoadWhOptions<unknown, WhDailyTable>, "mapping">,
) => Promise<number>;

interface WindowEntry {
  provider: string;
  stream: string;
  table: WhDailyTable;
  /** A period table's period: its streams share the table, one per period. */
  period?: WhPeriod | undefined;
  load: WindowLoader;
}

function entry<Payload, Table extends WhDailyTable>(
  mapping: WhMapping<Payload, Table>,
): WindowEntry {
  return {
    provider: mapping.provider,
    stream: mapping.stream,
    table: mapping.table,
    period: mapping.period,
    load: (opts) => loadWh({ ...opts, mapping }),
  };
}

export { reachMapping, reachPeriodRow } from "./reach.ts";

/** The window mappings, checked together: one stream per provider and table. */
export const windowMappings: readonly WindowEntry[] = [
  entry(googleCampaignPerformance),
  entry(googleConversionActions),
  entry(googleAdGroups),
  entry(googleAds),
  entry(googleDevices),
  entry(googleKeywords),
  entry(googleSearchTerms),
  entry(googleAdGroupActions),
  entry(googleSearchShare),
  entry(googleReachWeekly),
  entry(googleReachMonthly),
  entry(metaCampaignInsights),
  entry(metaCampaignActions),
  entry(metaAdSets),
  entry(metaAds),
  entry(metaDevices),
  entry(metaAdActions),
  entry(metaDeviceActions),
  entry(metaReachWeekly),
  entry(metaReachMonthly),
  entry(tiktokCampaignReport),
  entry(tiktokCampaignActions),
  entry(tiktokAdGroups),
  entry(tiktokAds),
  entry(tiktokAdActions),
  entry(tiktokReachWeekly),
  entry(tiktokReachMonthly),
  entry(linkedinCampaignReport),
  entry(linkedinCampaignActions),
  entry(linkedinCreativeReport),
  entry(linkedinCreativeActions),
  entry(linkedinReachWeekly),
  entry(linkedinReachMonthly),
  entry(microsoftCampaignPerformance),
  entry(microsoftConversionGoals),
  entry(microsoftAdGroups),
  entry(microsoftKeywords),
  entry(microsoftSearchTerms),
  entry(amazonCampaignReport),
  entry(amazonCampaignActions),
  entry(amazonAdGroups),
  entry(amazonKeywords),
  entry(amazonSearchTerms),
  entry(pinterestCampaignReport),
  entry(pinterestCampaignActions),
  entry(pinterestAdGroups),
  entry(pinterestAds),
  entry(pinterestAdActions),
  entry(snapchatCampaignReport),
  entry(snapchatCampaignActions),
  entry(snapchatAdSquads),
  entry(snapchatAds),
  entry(snapchatAdActions),
  entry(redditCampaignReport),
  entry(redditCampaignActions),
  entry(redditAdGroups),
  entry(redditAds),
  entry(redditAdActions),
  entry(choozleCampaignReport),
  entry(choozleCampaignActions),
  entry(choozleAdGroups),
  entry(choozleAdGroupActions),
  entry(criteoCampaignReport),
  entry(criteoCampaignActions),
  entry(criteoAdGroups),
  entry(criteoAdGroupActions),
  entry(adrollCampaignReport),
  entry(adrollCampaignActions),
  entry(mntnCampaignPerformance),
  entry(ga4Sessions),
  entry(ga4KeyEvents),
  entry(ga4Geo),
  entry(ga4Campaigns),
  entry(ga4Devices),
  entry(ga4LandingPages),
  entry(ga4Pages),
  entry(ga4Events),
  entry(ga4Items),
  entry(ga4UsersDaily),
  entry(ga4UsersWeekly),
  entry(ga4UsersMonthly),
  entry(gscDevices),
  entry(gscQueries),
  entry(klaviyoCampaigns),
  entry(klaviyoFlows),
  entry(omnisendCampaigns),
  entry(omnisendAutomations),
  entry(attentiveCampaigns),
  entry(attentiveJourneys),
  entry(merchantPerformance),
  entry(merchantProductsDaily),
  entry(youtubeChannelDaily),
  entry(youtubeVideoDaily),
  entry(youtubeTrafficDaily),
  entry(youtubeChannelSnapshot),
  entry(facebookPageDaily),
  entry(facebookPageFollowers),
  entry(facebookReachDay),
  entry(facebookReachWeek),
  entry(facebookReachDays28),
  entry(facebookPostSnapshots),
  entry(instagramAccountDaily),
  entry(instagramAccountSnapshot),
  entry(instagramReachDay),
  entry(instagramReachWeek),
  entry(instagramReachMonth),
  entry(instagramPostSnapshots),
  entry(linkedinPageDaily),
  entry(linkedinPageFollowers),
  entry(linkedinPostSnapshots),
  entry(tiktokAccountDaily),
  entry(tiktokAccountFollowers),
  entry(tiktokReachDay),
  entry(pinterestProfileDaily),
  entry(pinterestProfileFollowers),
  entry(hubspotContacts),
  entry(hubspotEmails),
  entry(mailchimpCampaigns),
  entry(rechargeSnapshot),
  entry(skioSnapshot),
  entry(sheetsTableDaily),
  entry(csvTableDaily),
  entry(httpTableDaily),
  entry(googleSettingsSnapshot),
  entry(metaSettingsSnapshot),
  entry(tiktokSettingsSnapshot),
  entry(microsoftSettingsSnapshot),
  entry(linkedinSettingsSnapshot),
  entry(pinterestSettingsSnapshot),
  entry(snapchatSettingsSnapshot),
  entry(redditSettingsSnapshot),
  entry(amazonSettingsSnapshot),
  entry(criteoSettingsSnapshot),
  entry(semrushDomainMonthly),
  entry(semrushBacklinksMonthly),
  entry(semrushPositionTracking),
  entry(okendoReviewsDaily),
  entry(okendoReviewProductsDaily),
  entry(judgeMeReviewsDaily),
  entry(judgeMeReviewProductsDaily),
  entry(yotpoReviewsDaily),
  entry(yotpoReviewProductsDaily),
  entry(callrailCalls),
  entry(callrailForms),
  entry(impactActions),
];

/** The loader for a provider's stream, if it has a window mapping. */
export function windowLoaderFor(provider: string, stream: string): WindowLoader | undefined {
  return windowMappings.find((m) => m.provider === provider && m.stream === stream)?.load;
}

/** Loads whole groups (orders) of a stream through its mapping; the mapping's types stay inside. */
export type GroupLoader = (
  opts: Omit<LoadWhGroupsOptions<unknown, WhGroupTable>, "mapping">,
) => Promise<number>;

interface GroupEntry {
  provider: string;
  stream: string;
  table: WhGroupTable;
  /** The table's column holding the stream's `restateBy` value. */
  group: PgColumn;
  load: GroupLoader;
}

function groupEntry<Payload, Table extends WhGroupTable>(
  mapping: WhGroupMapping<Payload, Table>,
): GroupEntry {
  return {
    provider: mapping.provider,
    stream: mapping.stream,
    table: mapping.table,
    group: mapping.group,
    load: (opts) => loadWhGroups({ ...opts, mapping }),
  };
}

/** The group mappings: streams restated by group (Shopify's orders, Recharge's and Skio's records). */
export const groupMappings: readonly GroupEntry[] = [
  groupEntry(shopifySaleLines),
  groupEntry(shopifyOrderRows),
  groupEntry(hubspotDeals),
  groupEntry(rechargeSubscriptions),
  groupEntry(rechargeCharges),
  groupEntry(skioSubscriptions),
  groupEntry(googleChangeLog),
  groupEntry(metaChangeLog),
];

/** The loader for a provider's group-restated stream, if it has one. */
export function groupLoaderFor(provider: string, stream: string): GroupLoader | undefined {
  return groupMappings.find((m) => m.provider === provider && m.stream === stream)?.load;
}

/** The wh table and group column of a provider's group-restated stream, if it has a mapping. */
export function groupTableFor(
  provider: string,
  stream: string,
): { table: WhGroupTable; group: PgColumn } | undefined {
  const entry = groupMappings.find((m) => m.provider === provider && m.stream === stream);
  return entry && { table: entry.table, group: entry.group };
}

/** Every mapping, window and group, for checkWhMappings: one stream per provider and table. */
export const allMappings: readonly {
  provider: string;
  stream: string;
  table: WhDailyTable | WhGroupTable;
  period?: WhPeriod | undefined;
}[] = [...windowMappings, ...groupMappings];

/**
 * Tables a stream fills beside its own mapping: post names, which the day streams carry (ADR
 * 0046) and posts published reads (ADR 0052), and YouTube's post snapshots, running totals of
 * its per-video days that its video load computes (social.ts). Never checked by checkWhMappings:
 * no load replaces these by window.
 */
export const derivedFeeds: readonly { provider: string; stream: string; table: PgTable }[] = [
  { provider: "facebook-pages", stream: "page_daily", table: socialPosts },
  { provider: "instagram", stream: "account_daily", table: socialPosts },
  { provider: "linkedin-pages", stream: "page_daily", table: socialPosts },
  { provider: "tiktok", stream: "account_daily", table: socialPosts },
  { provider: "youtube", stream: "video_daily", table: socialPosts },
  { provider: "youtube", stream: "video_daily", table: socialPostSnapshot },
  // Changes seen by comparing settings snapshots (ADR 0053).
  { provider: "google-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "meta-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "tiktok-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "microsoft-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "linkedin-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "pinterest-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "snapchat-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "reddit-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "amazon-ads", stream: "settings_snapshot", table: adChangeEvents },
  { provider: "criteo", stream: "settings_snapshot", table: adChangeEvents },
];

/** Every stream that fills a table, by mapping or beside one: which providers a table holds. */
export const tableFeeds: readonly { provider: string; stream: string; table: PgTable }[] = [
  ...allMappings,
  ...derivedFeeds,
];

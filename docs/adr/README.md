# Architecture decision records

Each ADR records one decision: the context, what we decided, and what follows from it. EJ accepts
or rejects each one. An accepted ADR changes only through a new ADR that supersedes it.

| ADR                                                     | Title                                                                   | Status   |
| ------------------------------------------------------- | ----------------------------------------------------------------------- | -------- |
| [0001](0001-tenancy-and-rls.md)                         | Tenancy: `workspace_id` everywhere and RLS                              | Accepted |
| [0002](0002-warehouse.md)                               | Warehouse layout, grain and restatement                                 | Accepted |
| [0003](0003-repositories.md)                            | Public core, private cloud                                              | Accepted |
| [0004](0004-core-data-model.md)                         | Core data model                                                         | Accepted |
| [0005](0005-drizzle.md)                                 | Drizzle for queries, hand-written SQL migrations                        | Accepted |
| [0006](0006-credential-encryption.md)                   | Credential encryption                                                   | Accepted |
| [0007](0007-auth.md)                                    | Sign-in with Better Auth                                                | Accepted |
| [0008](0008-jobs.md)                                    | Background jobs on pg-boss                                              | Accepted |
| [0009](0009-semantic-layer-and-query-api.md)            | Semantic layer bindings and the query API                               | Accepted |
| [0010](0010-logins-and-connections.md)                  | Logins and connections, many to many                                    | Accepted |
| [0011](0011-engagements-and-efforts.md)                 | Engagements, efforts and targets                                        | Accepted |
| [0012](0012-brand-not-client.md)                        | Brand, not client                                                       | Accepted |
| [0013](0013-leads-are-chosen-key-events.md)             | Leads are the brand's chosen key events                                 | Accepted |
| [0014](0014-custom-dimensions.md)                       | Custom dimensions: rules over campaigns                                 | Accepted |
| [0015](0015-custom-data.md)                             | Custom data: one long fact table                                        | Accepted |
| [0016](0016-purchases-are-chosen-conversion-actions.md) | Purchases are the brand's chosen conversion actions                     | Accepted |
| [0017](0017-plugin-host-services.md)                    | Plugin host services                                                    | Accepted |
| [0018](0018-system-role-policies.md)                    | The system role crosses workspaces through policies                     | Accepted |
| [0019](0019-reports-and-the-report-builder.md)          | Reports and the report builder                                          | Accepted |
| [0020](0020-share-links.md)                             | Share links                                                             | Accepted |
| [0021](0021-mcp-server.md)                              | The MCP server                                                          | Accepted |
| [0022](0022-organic-local-merchant-crm-seo-facts.md)    | Warehouse facts for organic, local, merchant, CRM and SEO sources       | Accepted |
| [0023](0023-paid-ad-engagement.md)                      | Paid ad engagement on the ad facts                                      | Accepted |
| [0024](0024-ai-assistant.md)                            | The AI assistant                                                        | Accepted |
| [0025](0025-data-retention.md)                          | Optional warehouse data retention                                       | Accepted |
| [0026](0026-email-rates-over-engaged-deliveries.md)     | HubSpot's marketing emails as their own source                          | Accepted |
| [0027](0027-http-request-connector.md)                  | An HTTP request connector a team configures itself                      | Accepted |
| [0028](0028-a-platforms-day-is-the-brands-day.md)       | A platform's day is the brand's day                                     | Accepted |
| [0029](0029-brand-theme.md)                             | A brand's theme: logo, accent and chart colors                          | Accepted |
| [0030](0030-operate-as.md)                              | Operate as: a host-started, time-limited session as a member            | Accepted |
| [0031](0031-region-and-country.md)                      | Region and country                                                      | Accepted |
| [0032](0032-breakdowns-and-landed-metrics.md)           | Breakdowns and metrics for data already landed                          | Accepted |
| [0033](0033-everything-useful-from-ga4.md)              | Everything useful from GA4                                              | Accepted |
| [0034](0034-shopify-data.md)                            | Shopify data for marketing reports                                      | Accepted |
| [0035](0035-ad-platform-detail.md)                      | Ad platform detail below the campaign                                   | Accepted |
| [0036](0036-ahrefs-beside-semrush.md)                   | Ahrefs beside Semrush on the SEO tables                                 | Accepted |
| [0037](0037-assistant-write-tools-as-drafts.md)         | The assistant's write tools return drafts                               | Accepted |
| [0038](0038-marketing-mix-modeling.md)                  | Marketing mix modeling as an optional module                            | Proposed |
| [0039](0039-workspace-deletion.md)                      | Deleting a workspace                                                    | Accepted |
| [0040](0040-http-egress-guard.md)                       | A connector's `ctx.http` refuses private addresses                      | Accepted |
| [0041](0041-live-id-restatement.md)                     | Restate a record stream against its live ids                            | Accepted |
| [0042](0042-never-blend-sources.md)                     | Backcast never blends sources                                           | Accepted |
| [0043](0043-lookup-tables.md)                           | Lookup tables: name any dimension's values                              | Accepted |
| [0044](0044-every-source-dimensions-and-metrics.md)     | Every source's dimensions and metrics on the Fields page                | Accepted |
| [0045](0045-custom-metrics-replace-blends.md)           | Custom metrics replace blends                                           | Accepted |
| [0046](0046-facebook-pages-and-instagram.md)            | Organic Facebook Pages and Instagram                                    | Accepted |
| [0047](0047-product-reviews-okendo-and-judge-me.md)     | Product reviews from Okendo and Judge.me                                | Accepted |
| [0048](0048-subscriptions-from-recharge.md)             | Subscriptions from Recharge                                             | Accepted |
| [0049](0049-callrail-calls-and-form-submissions.md)     | Phone calls and form submissions from CallRail                          | Accepted |
| [0050](0050-organic-tiktok-and-pinterest.md)            | Organic TikTok and Pinterest                                            | Accepted |
| [0051](0051-nullable-ad-clicks.md)                      | Ad clicks can be null for platforms that report none                    | Accepted |
| [0052](0052-organic-post-performance-and-categories.md) | Organic post performance, posting activity and post categories          | Accepted |
| [0053](0053-timeline-flags.md)                          | Timeline flags: notes, campaign changes and creative launches on charts | Accepted |
| [0054](0054-post-permalinks.md)                         | Post permalinks                                                         | Accepted |
| [0055](0055-sms-from-attentive-and-postscript.md)       | SMS from Attentive's data feeds, and why Postscript waits               | Accepted |
| [0056](0056-affiliate-results-from-impact-and-awin.md)  | Affiliate results from Impact.com and Awin                              | Accepted |
| [0057](0057-subscriptions-from-skio.md)                 | Subscriptions from Skio                                                 | Accepted |
| [0058](0058-sms-metrics.md)                             | SMS metrics                                                             | Accepted |
| [0059](0059-published-reports-for-plugins.md)           | Published reports, outside email and written summaries for plugins      | Accepted |
| [0060](0060-brand-scopes-and-clients.md)                | Brand-scoped members and a client role                                  | Accepted |
| [0061](0061-audit-log.md)                               | An audit log a host turns on                                            | Accepted |
| [0062](0062-queries-across-brands.md)                   | Queries across brands for plugins                                       | Accepted |
| [0063](0063-white-label-frame-and-custom-domains.md)    | A white-label frame and custom domains                                  | Accepted |
| [0064](0064-saml-sign-in.md)                            | SAML sign-in through a workspace's identity provider                    | Accepted |
| [0065](0065-sign-in-that-recognizes-you.md)             | Sign-in that recognizes you, password reset and ways to sign in         | Accepted |

Copy [template.md](template.md) for a new ADR and take the next number.

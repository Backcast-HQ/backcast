// Connectors the worker runs, by provider id. Every stream of each has a warehouse mapping.
import type { ConnectorDefinition } from "@backcast/connectors-sdk";
import { connector as adroll } from "@backcast/connector-adroll";
import { connector as amazonAds } from "@backcast/connector-amazon-ads";
import { connector as attentive } from "@backcast/connector-attentive";
import { connector as callrail } from "@backcast/connector-callrail";
import { connector as choozle } from "@backcast/connector-choozle";
import { connector as criteo } from "@backcast/connector-criteo";
import { connector as csv } from "@backcast/connector-csv";
import { connector as facebookPages } from "@backcast/connector-facebook-pages";
import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as googleAds } from "@backcast/connector-google-ads";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as http } from "@backcast/connector-http";
import { connector as hubspot } from "@backcast/connector-hubspot";
import { connector as impact } from "@backcast/connector-impact";
import { connector as instagram } from "@backcast/connector-instagram";
import { connector as judgeMe } from "@backcast/connector-judge-me";
import { connector as klaviyo } from "@backcast/connector-klaviyo";
import { connector as linkedinAds } from "@backcast/connector-linkedin-ads";
import { connector as linkedinPages } from "@backcast/connector-linkedin-pages";
import { connector as mailchimp } from "@backcast/connector-mailchimp";
import { connector as merchantCenter } from "@backcast/connector-merchant-center";
import { connector as metaAds } from "@backcast/connector-meta-ads";
import { connector as microsoftAds } from "@backcast/connector-microsoft-ads";
import { connector as mntn } from "@backcast/connector-mntn";
import { connector as okendo } from "@backcast/connector-okendo";
import { connector as omnisend } from "@backcast/connector-omnisend";
import { connector as pinterest } from "@backcast/connector-pinterest";
import { connector as pinterestAds } from "@backcast/connector-pinterest-ads";
import { connector as recharge } from "@backcast/connector-recharge";
import { connector as redditAds } from "@backcast/connector-reddit-ads";
import { connector as semrush } from "@backcast/connector-semrush";
import { connector as snapchatAds } from "@backcast/connector-snapchat-ads";
import { connector as sheets } from "@backcast/connector-sheets";
import { connector as shopify } from "@backcast/connector-shopify";
import { connector as skio } from "@backcast/connector-skio";
import { connector as tiktok } from "@backcast/connector-tiktok";
import { connector as tiktokAds } from "@backcast/connector-tiktok-ads";
import { connector as yotpo } from "@backcast/connector-yotpo";
import { connector as youtube } from "@backcast/connector-youtube";

/**
 * Widens one connector for the registry. Each argument is still checked against the SDK's type, so
 * a connector export that changes shape fails typecheck here, not at sync time.
 */
function register<Config, Credentials>(
  connector: ConnectorDefinition<Config, Credentials>,
): ConnectorDefinition<unknown, unknown> {
  // Sound for the runner: it parses config and credentials with the connector's own schemas
  // before every call, so each connector only ever sees its own types.
  return connector as unknown as ConnectorDefinition<unknown, unknown>;
}

export const connectors: ReadonlyMap<string, ConnectorDefinition<unknown, unknown>> = new Map(
  [
    register(shopify),
    register(googleAds),
    register(metaAds),
    register(tiktokAds),
    register(tiktok),
    register(microsoftAds),
    register(linkedinAds),
    register(linkedinPages),
    register(amazonAds),
    register(pinterestAds),
    register(pinterest),
    register(snapchatAds),
    register(redditAds),
    register(choozle),
    register(criteo),
    register(adroll),
    register(mntn),
    register(facebookPages),
    register(instagram),
    register(ga4),
    register(gsc),
    register(hubspot),
    register(callrail),
    register(impact),
    register(recharge),
    register(skio),
    register(semrush),
    register(okendo),
    register(judgeMe),
    register(yotpo),
    register(klaviyo),
    register(mailchimp),
    register(omnisend),
    register(attentive),
    register(merchantCenter),
    register(youtube),
    register(sheets),
    register(csv),
    register(http),
  ].map((c) => [c.id, c]),
);

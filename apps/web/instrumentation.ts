import type { Instrumentation } from "next";

// Server-side error reporting, only when SENTRY_DSN is set. Events are scrubbed of credentials
// before they leave (see @backcast/core errorReportingOptions).

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { errorReportingOptions, retentionSettings, retentionWarnings } =
    await import("@backcast/core");
  const options = errorReportingOptions();
  const Sentry = options ? await import("@sentry/node") : undefined;
  if (options) Sentry?.init(options);
  // Two plugins setting the same host service is a build mistake, and a workspace domain that
  // can't work a setup one: refuse to start, not to serve.
  const { hostServices } = await import("./lib/plugins.ts");
  const { checkServerHostname, workspaceDomain } = await import("./lib/workspace-hosts.ts");
  const { emailVerificationOn } = await import("./lib/email-verification.ts");
  try {
    hostServices();
    // A workspace domain that can't work (see lib/workspace-hosts.ts) stops startup too.
    workspaceDomain();
    checkServerHostname();
    // So does email verification without email, which would lock out every new account.
    emailVerificationOn(process.env);
    // And a data retention setting under 13 months (ADR 0025); one too short for year over year
    // only warns.
    for (const warning of retentionWarnings(retentionSettings(process.env))) {
      console.warn(warning);
    }
    // And a BACKCAST_EGRESS_ALLOW entry that isn't an address or range, or an e2e flag that
    // bypasses the connectors' address guard on in production (ADR 0040).
    const { egressWarnings } = await import("@backcast/connectors-sdk/egress");
    for (const warning of egressWarnings(process.env)) console.warn(warning);
    // And a BACKCAST_AI_EGRESS_ALLOW entry that isn't a host:port, address or range (ADR 0024).
    const { aiEgressPolicy } = await import("@backcast/ai/egress");
    aiEgressPolicy(process.env);
    // And a master key that's malformed or guessable, which would otherwise only fail on the first
    // save or read of a credential. A host plugin's keyring service may stand in when it's unset.
    if (process.env.BACKCAST_MASTER_KEY) {
      const { envMasterKeyring } = await import("@backcast/db");
      envMasterKeyring(process.env);
    }
  } catch (error) {
    Sentry?.captureException(error);
    await Sentry?.flush(2000);
    // Next logs a throw from here but keeps the server up, failing every request: exit instead.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
    return;
  }
  // Custom domains (ADR 0063), where a plugin has them: the proxy and the pages share this matcher.
  const { setCustomHosts } = await import("./lib/custom-host.ts");
  const { customHostsFrom } = await import("./lib/custom-host-setup.ts");
  setCustomHosts(customHostsFrom(hostServices()));
  // And whether there's sign-in through identity providers (ADR 0064).
  const { setSsoOn } = await import("./lib/sso-on.ts");
  setSsoOn(hostServices().sso !== undefined);
  // A new install's first account needs a one-time setup code: while there are no users, each
  // start prints a fresh one to the log (lib/auth.ts).
  if (
    process.env.DATABASE_SYSTEM_URL &&
    process.env.BACKCAST_AUTH_SECRET &&
    process.env.BACKCAST_BASE_URL
  ) {
    const { announceSetupCode } = await import("./lib/auth.ts");
    await announceSetupCode();
  }
  // Each plugin's start, with services bound to it (ADR 0019): the app role, one workspace at a
  // time. A plugin's failure is logged; the app carries on.
  const { plugins } = await import("@backcast/plugins");
  const { startPlugins } = await import("@backcast/plugin-api");
  const {
    auditServices,
    pluginMailServices,
    pluginShareLinkServices,
    publishedReports,
    ssoServices,
    templateReportServices,
    workspaceDeletionServices,
  } = await import("@backcast/db");
  const { canSendEmail, sendEmail } = await import("@backcast/core/email");
  const { getDb, getSystemDb, getVault } = await import("./lib/db.ts");
  const { auditLog } = await import("./lib/audit.ts");
  const { operateAsServices } = await import("./lib/operate-as-service.ts");
  const { brandServices } = await import("@backcast/semantic");
  const { appNow } = await import("./lib/clock.ts");
  const { pluginChangeDeps } = await import("./lib/plugin-changes.ts");
  const { customHosts } = await import("./lib/custom-host.ts");
  const originFor = async (id: string) => (await customHosts()?.originFor(id)) ?? null;
  startPlugins(
    plugins,
    (plugin) => ({
      reports: {
        ...templateReportServices(getDb().tenant, plugin.name, (id) => auditLog().system(id)),
        // Published reports (ADR 0059), under RLS.
        published: (workspaceId, brandId) => publishedReports(getDb().tenant, workspaceId, brandId),
        // Loaded on first use: it brings the report's own code.
        run: async (request) =>
          (await import("@backcast/report-run")).runPublishedReport(
            getDb().tenant,
            request,
            appNow(),
          ),
      },
      // Links to published reports, recorded as this plugin's (ADR 0059).
      shareLinks: pluginShareLinkServices(
        {
          tenant: getDb().tenant,
          vault: getVault,
          system: () => (process.env.DATABASE_SYSTEM_URL ? getSystemDb() : undefined),
          audit: (id) => auditLog().system(id),
          originFor,
          ...pluginChangeDeps(plugin.name),
        },
        plugin.name,
      ),
      // Sessions as a member (ADR 0030): only a plugin can start one.
      sessions: operateAsServices(plugin.name),
      // Support actions for a host's staff, loaded on first use: they need the auth server.
      support: {
        resendVerification: async (userId) =>
          (await import("./lib/support-services.ts")).resendVerification(userId),
        resendInvitation: async (workspaceId, invitationId) =>
          (await import("./lib/support-services.ts")).resendInvitation(workspaceId, invitationId),
      },
      // Deleting a workspace for the host (ADR 0039), as backcast_system.
      workspaces: workspaceDeletionServices(() =>
        process.env.DATABASE_SYSTEM_URL ? getSystemDb() : undefined,
      ),
      // The audit log (ADR 0061): read under RLS, pruned as backcast_system.
      audit: auditServices(
        () => getDb().tenant,
        () => (process.env.DATABASE_SYSTEM_URL ? getSystemDb() : undefined),
      ),
      // A checked draft of a report's summary (ADR 0059), loaded on first use.
      ai: {
        summarize: async (request) =>
          (await import("@backcast/report-run/summary")).summarizeReport(
            {
              tenant: getDb().tenant,
              vault: getVault(),
              now: appNow,
              operating: pluginChangeDeps(plugin.name).operating,
            },
            plugin.name,
            request,
          ),
      },
      // Workspaces' identity providers (ADR 0064), as backcast_system.
      sso: ssoServices(
        () => (process.env.DATABASE_SYSTEM_URL ? getSystemDb() : undefined),
        (id) => auditLog().system(id),
        plugin.name,
      ),
      // Email through the core's setup, as backcast_system.
      mail: pluginMailServices(
        {
          system: () => (process.env.DATABASE_SYSTEM_URL ? getSystemDb() : undefined),
          canSend: canSendEmail,
          send: sendEmail,
          outside: () => ({ tenant: getDb().tenant, vault: getVault() }),
          originFor,
          ...pluginChangeDeps(plugin.name),
          // Only the error's class: an SMTP error can echo the message.
          onError: (error) =>
            console.warn(
              `A plugin's email failed: ${error instanceof Error ? error.name : "unknown"}`,
            ),
        },
        plugin.name,
      ),
      // Many brands at once (ADR 0062), as the app role and the member named.
      ...brandServices({
        tenant: getDb().tenant,
        now: () => appNow(),
        // Only the error's class: a query's message can echo its values.
        onError: (error) =>
          console.warn(
            `A brand couldn't be read for a plugin: ${error instanceof Error ? error.name : "unknown"}`,
          ),
      }),
    }),
    (plugin, error) => {
      Sentry?.captureException(error);
      console.error(`The plugin ${plugin.name} failed to start:`, error);
    },
  );
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs" || !process.env.SENTRY_DSN) return;
  const Sentry = await import("@sentry/node");
  const { redactText } = await import("@backcast/core");
  Sentry.captureException(error, {
    // Path and method only: headers can carry cookies and tokens. A share link's path is its token,
    // so it's scrubbed too (and the event again, before it's sent).
    extra: {
      method: request.method,
      path: redactText(request.path.split("?")[0] ?? ""),
      ...context,
    },
  });
};

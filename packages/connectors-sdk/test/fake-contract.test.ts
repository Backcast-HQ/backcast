// The fake connector must pass the same contract every real connector runs.
import {
  describeConnectorContract,
  fakeAdsConnector,
  fakeAdsServer,
  testContext,
} from "../src/testing/index.ts";

describeConnectorContract(fakeAdsConnector, {
  today: "2026-12-07",
  context: () =>
    testContext({
      config: { accountId: "1234" },
      credentials: { apiToken: "test-token-123" },
      http: fakeAdsServer().handler,
    }),
});

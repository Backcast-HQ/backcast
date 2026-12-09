// Test helpers for connector packages. Import from "@backcast/connectors-sdk/testing" in tests only.
export { describeConnectorContract } from "./harness.ts";
export { fakeAdsConnector, fakeAdsServer, type FakeAdsRow } from "./fake.ts";
export {
  MemoryCredentialStore,
  MemoryDestination,
  recordedHttp,
  testContext,
  type LogLine,
  type Recording,
} from "./memory.ts";

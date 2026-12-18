// The http the worker hands connectors refuses addresses that aren't public (ADR 0040), so a
// connector fetching a typed URL can't reach the database, another container or cloud metadata.
import { PermanentError } from "@backcast/connectors-sdk";
import { privateAddressIn } from "@backcast/connectors-sdk/egress";
import { describe, expect, it } from "vitest";
import { connectorHttp } from "../src/http.ts";

describe("connectorHttp", () => {
  it.each([
    "http://169.254.169.254/latest/meta-data/",
    "http://[fd00:ec2::254]/latest/meta-data/",
    "http://127.0.0.1:5432/",
    "https://[::1]/",
    // A name that resolves to loopback: refused at the lookup, before connecting.
    "http://localhost:5432/",
  ])("refuses %s", async (url) => {
    const failed = await connectorHttp(new Request(url)).catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(PermanentError);
    expect(privateAddressIn(failed)).not.toBeNull();
  });
});

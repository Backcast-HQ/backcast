// Kept apart from the loader so the web app can name the demo workspace without bundling the
// generator and the warehouse code behind it (`@backcast/demo/workspace`).

/** The demo workspace. Its ids are fixed so a reload finds and replaces the same rows. */
export const DEMO_WORKSPACE = {
  id: "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de001",
  name: "Demo",
  slug: "demo",
} as const;

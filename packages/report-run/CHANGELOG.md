# @backcast/report-run

## 0.24.0

### Patch Changes

- 6438b98: A metric's acronyms keep their capitals in a sentence: a target reads "Stay above 1.40× ad conversion
  ROAS from Meta Ads", where it said "roas". So do names such as ThruPlay and Google Ads.
- Updated dependencies [649e5c1]
- Updated dependencies [43c7476]
- Updated dependencies [2402471]
- Updated dependencies [9834cbf]
  - @backcast/plugin-api@0.24.0
  - @backcast/db@0.24.0
  - @backcast/goals@0.24.0
  - @backcast/semantic@0.24.0
  - @backcast/ai@0.24.0
  - @backcast/core@0.24.0
  - @backcast/reporting@0.24.0

## 0.23.0

### Minor Changes

- 98c3da3: Plugins can read a published report's values as plain data with `core.reports.run`: every page's modules with their titles, metrics, rows, comparisons and changes, as a share link's reader sees them.
- e375ad7: Plugins can ask for a written summary of a published report (`core.ai.summarize`), with the workspace's own model and limits. It's always a draft: every number is checked against a fresh run of the report, and those that don't trace come back named for whoever approves it. Run `backcast migrate` (0124). The worker calls the model too, so set `BACKCAST_AI_EGRESS_ALLOW` there as on the web app (Compose and the quick start already do); it won't start on an entry it can't read.

### Patch Changes

- 8bb504e: Internal: the code that runs a saved report and puts its answers into rows and words moves out of the web app into `@backcast/report-run`, so the worker can use it. Nothing changes on any page.
- Updated dependencies [ee707be]
- Updated dependencies [4a5b411]
- Updated dependencies [2d78388]
- Updated dependencies [0c65fc2]
- Updated dependencies [ae6da7b]
- Updated dependencies [1e9b91a]
- Updated dependencies [b3e8880]
- Updated dependencies [5b3e8b9]
- Updated dependencies [d12d462]
- Updated dependencies [57cb494]
- Updated dependencies [5e1ab64]
- Updated dependencies [358afe5]
- Updated dependencies [796f1cf]
- Updated dependencies [0dcaaf1]
- Updated dependencies [eeb4712]
- Updated dependencies [27aa587]
- Updated dependencies [bee1252]
- Updated dependencies [e2dad9c]
- Updated dependencies [98c3da3]
- Updated dependencies [e375ad7]
- Updated dependencies [085fdbf]
- Updated dependencies [e3bccf7]
- Updated dependencies [4d4300f]
- Updated dependencies [8bb504e]
- Updated dependencies [0105835]
- Updated dependencies [349da19]
- Updated dependencies [af6e5b1]
- Updated dependencies [cd3c8cb]
- Updated dependencies [42d014f]
- Updated dependencies [f9ccffb]
- Updated dependencies [26ae5ec]
- Updated dependencies [25c5278]
- Updated dependencies [cad34a6]
  - @backcast/db@0.23.0
  - @backcast/plugin-api@0.23.0
  - @backcast/semantic@0.23.0
  - @backcast/core@0.23.0
  - @backcast/ai@0.23.0
  - @backcast/reporting@0.23.0
  - @backcast/goals@0.23.0

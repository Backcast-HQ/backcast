# @backcast/plugin-api

## 0.10.0

### Patch Changes

- Updated dependencies [95b4a4f]
- Updated dependencies [2991a2e]
- Updated dependencies [5d6f9b8]
- Updated dependencies [6cc9317]
- Updated dependencies [a5deccd]
- Updated dependencies [c15f87f]
  - @backcast/db@0.10.0
  - @backcast/auth@0.10.0

## 0.9.0

### Minor Changes

- aa69722: Two optional host services: `brandAllowance`, asked under a lock on the workspace before a brand is added, whose refusal shows its reason and link on the form; and `workspaceLinks`, which adds a host's links to the workspace's menu by role. A self-hosted install with no plugins works as before.
- dd72675: An optional `workspaceAccess` host service lets a hosted deployment make a workspace read only. Its pages and the read API keep working, changes are refused with the host's message, a banner shows it, and scheduled syncs pause. Members can still leave. `GET /api/auth/get-session` is now a documented contract for a host's own pages. A self-hosted install with no plugins works as before.

### Patch Changes

- Updated dependencies [aa69722]
- Updated dependencies [dd72675]
- Updated dependencies [43c5eef]
- Updated dependencies [aca2f66]
  - @backcast/db@0.9.0
  - @backcast/auth@0.9.0

## 0.8.0

### Minor Changes

- f465b38: With workspace subdomains on, invitation and connection-alert emails link to the workspace's own host, and a workspace can't take the shared host's label as its address. A new optional `slugPolicy` host service lets a host add its own rules for workspace addresses. Without the setting or a plugin nothing changes.

### Patch Changes

- Updated dependencies [23d77e4]
- Updated dependencies [3203efd]
  - @backcast/auth@0.8.0
  - @backcast/db@0.8.0

## 0.7.0

### Patch Changes

- Updated dependencies [ab2e475]
- Updated dependencies [c074482]
- Updated dependencies [b087552]
  - @backcast/db@0.7.0
  - @backcast/auth@0.7.0

## 0.6.0

### Minor Changes

- 4927ea3: Plugins can now register with the core. `@backcast/plugin-api` exports `definePlugin` and the first host services, both optional: a master keyring in place of `BACKCAST_MASTER_KEY`, and a sign-up policy in place of "first person, then invited". The web app and the worker read their plugins from the new `@backcast/plugins` package, which is empty in the core, and refuse to start if two plugins set the same service. A self-hosted install has no plugins and behaves as before.

### Patch Changes

- Updated dependencies [3ef0344]
- Updated dependencies [7db4851]
- Updated dependencies [ab222c2]
- Updated dependencies [409ee1d]
- Updated dependencies [4927ea3]
- Updated dependencies [7e6e3e7]
- Updated dependencies [6a350a1]
- Updated dependencies [0688124]
- Updated dependencies [1cc8b53]
  - @backcast/db@0.6.0
  - @backcast/auth@0.6.0

## 0.5.0

No changes in this release.

## 0.4.0

No changes in this release.

## 0.3.0

No changes in this release.

## 0.2.0

No changes in this release.

## 0.1.0

No changes in this release.

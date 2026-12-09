# Changesets

Every PR that changes a package adds a changeset: run `pnpm changeset`, pick the bump, and write
one line a user would understand. All `@backcast/*` packages share one version, so the bump is for
Backcast as a whole.

On merge to main, the release workflow keeps a "Version Packages" PR up to date. Merging that PR
tags `v<version>` and creates the GitHub release. Only the workflow creates tags.

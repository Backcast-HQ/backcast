# Contributor License Agreements

> **Both agreements are drafts pending legal review.** They were drafted by an AI assistant and
> are not legal advice. The CLA check is switched off until the maintainers publish final texts.

- [individual-cla.md](individual-cla.md): for anyone contributing as an individual.
- [entity-cla.md](entity-cla.md): for a company or other organization that lets its employees or
  contractors contribute.

Why Backcast asks for a CLA, and how to sign, is in [CONTRIBUTING.md](../CONTRIBUTING.md#license-and-the-contributor-license-agreement).
Both agreements cover every Backcast-HQ repository the project manages, including the Apache-2.0
SDK packages as well as the AGPL-3.0-only core.

## How the check works

`.github/workflows/cla.yml` runs [CLA Assistant
Lite](https://github.com/contributor-assistant/github-action), pinned to a commit, on every pull
request. It lists the GitHub accounts that wrote the pull request's commits, skips the allowlist
(bots, and Backcast-HQ members and people covered by an entity CLA), and comments asking anyone
who hasn't signed to post the signing phrase. When they do, it records the signature and re-runs
the check.

Two limits of the action to know before making the check required:

- It finds the run to re-run by the pull request's branch name, so if two open pull requests come
  from branches with the same name (say, two forks' `main`), signing may re-run the other one. The
  contributor can push a commit, or a maintainer can re-run the check, to turn it green.
- It matches the allowlist against each commit's GitHub login, or the git author name when the
  commit email isn't linked to an account. A commit can claim an allowlisted name, so check the
  commit authors on outside pull requests when reviewing.

Signatures are stored in a JSON file in a separate private repository, `Backcast-HQ/cla-signatures`,
not in this repository. That keeps this repository's branch and tag rulesets intact with no bypass,
and the workflow's own `GITHUB_TOKEN` only needs to comment on pull requests and re-run the check.
The workflow never checks out or runs code from a pull request.

The check skips itself, with a warning, until the `CLA_SIGNATURES_TOKEN` secret exists. It is not
a required check.

## Setting up the CLA check (maintainers)

Do this only once both agreements are approved and final.

1. **Finalize the texts.** Fill in every bracketed placeholder, decide on the optional clause in
   section 4, remove the draft notices, and merge that change to `main`.
2. **Create the signatures repository.** Create a private repository `Backcast-HQ/cla-signatures`
   with a `main` branch (initialize it with a README). Don't add a ruleset or branch protection to
   it: the action commits straight to `main`.
3. **Seed the signatures file.** The pinned action version fails to create the file itself (it
   checks for a missing file with `error.status === "404"`, but the status is a number). Commit a
   file at `signatures/v1/cla.json` in `cla-signatures` containing exactly:

   ```json
   { "signedContributors": [] }
   ```

4. **Create a token for the signatures repository.** Create a fine-grained personal access token
   with resource owner `Backcast-HQ`, access to only the `cla-signatures` repository, and the
   repository permission **Contents: Read and write** (Metadata: Read is added automatically).
   Give it an expiry and a calendar reminder to rotate it. If the organization requires approval
   for fine-grained tokens, approve it under the organization's settings. A GitHub App installed
   only on `cla-signatures` with Contents read and write works too, but the action needs a token
   in a secret either way.
5. **Add the secret.** In `Backcast-HQ/backcast`, add a repository secret `CLA_SIGNATURES_TOKEN`
   holding that token. Don't add it to an environment: the workflow doesn't use one.
6. **Try it.** Open a test pull request from an account that isn't on the allowlist, check the
   comment appears, sign it, and check the signature lands in `cla-signatures` and the check
   turns green.
7. **Make it required.** Add the `CLA signed` check to the "main and release branches" ruleset's
   required status checks.

## Keeping it up to date

- **New organization members**: add their GitHub username to `allowlist` in
  `.github/workflows/cla.yml`. The action can't look up organization membership.
- **Entity CLAs**: once an entity CLA is accepted, add each Schedule A username to `allowlist`,
  and remove people the entity takes off Schedule A.
- **Changing the agreement**: a material change to the text needs a new version. Bump the version
  in the documents and change `path-to-signatures` to a new file (`signatures/v2/cla.json`, seeded
  as in step 3), so everyone signs the new text.

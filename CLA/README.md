# Contributor License Agreements

- [individual-cla.md](individual-cla.md): for anyone contributing as an individual.
- [entity-cla.md](entity-cla.md): for a company or other organization that lets its employees or
  contractors contribute.

Why Backcast asks for a CLA, and how to sign, is in [CONTRIBUTING.md](../CONTRIBUTING.md#license-and-the-contributor-license-agreement).
Both agreements cover every Backcast-HQ repository the project manages, including the Apache-2.0
SDK packages as well as the AGPL-3.0-only core.

## How the check works

`.github/workflows/cla.yml` runs `scripts/cla.mjs` after every push to a pull request. It lists the
GitHub accounts that wrote the pull request's commits, leaves out the ones that don't need to sign
(`COVERED` in the script: bots, Backcast-HQ members and people under an entity CLA), and sets the
`CLA signed` status. If someone still has to sign, it says so in one comment on the pull request.

When that person posts the signing phrase, the check records their username, GitHub user ID, the
pull request, the time and a link to their comment, then turns green. They don't sign again.

Signatures are comments on one locked issue in this repository, labeled `cla`. The check creates it
with the first signature. Only comments by the workflow's own bot count, so nobody can sign for
someone else. Don't edit or delete them. There's no token to create or renew, and no outside action.

The workflow never checks out or runs code from a pull request. GitHub blocks the
`pull_request_target` trigger on public repositories by default, so it runs through `workflow_run`,
as the labels do.

It is not a required check yet. Two limits to know:

- It goes by the account GitHub links each commit's email to. Anyone can put another person's email
  on a commit, so check who wrote the commits on outside pull requests.
- It doesn't read `Co-authored-by` lines or record a co-author's signature. Ask a co-author to post
  the phrase on the pull request before merging: their comment is the record.

## Keeping it up to date

- **New organization members**: add their GitHub username to `COVERED` in `scripts/cla.mjs`.
- **Entity CLAs**: once an entity CLA is accepted, add each Schedule A username to `COVERED`, and
  remove people the entity takes off Schedule A.
- **Changing the agreement**: a material change to the text needs a new version. Bump it in the
  documents and in `VERSION` in the script, so everyone signs the new text.
- **Making it required**: after it has worked on a real outside pull request, add `CLA signed` to the
  "main and release branches" ruleset's required status checks.

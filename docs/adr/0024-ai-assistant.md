# 0024. The AI assistant

- Status: Accepted
- Extends: [0021](0021-mcp-server.md): the assistant calls the MCP server's read tools in process.
- Extends: [0006](0006-credential-encryption.md): the AI provider key is sealed in the same vault.
- Amends: [0017](0017-plugin-host-services.md): a read-only workspace still saves a person's own
  assistant conversations and usage rows, and lets them delete their conversations.
- Date: 2026-12-09

## Context

The open source core promises every AI feature on the user's own model and key. The first of them
is a chat assistant: someone on a brand's pages asks "how did Meta do last month against
target?" and gets an answer built from the brand's own numbers. Later features (builders for
dimensions, metrics, templates and targets, story finding) reuse what this ADR sets up, and each
gets its own ADR.

AGENTS.md already fixes the ground rules: providers through the Vercel AI SDK, provider keys under
envelope encryption and never logged or sent to the browser, AI output a draft until a person
accepts it, numbers in AI text from tool results with a checker that re-runs the queries, and text
inside the data treated as data. The MCP server (ADR 0021) gives outside assistants eight read
tools whose schemas are in `packages/core`; the in-app assistant must read the same way, so the
UI, the API, MCP and the assistant can't disagree.

What's left to decide: where the provider settings live and who sets them, how the assistant calls
the tools, how the number check works, how the model is kept from following text in the data, what
it costs and who pays, and what a hosted deployment may plug in.

## Decision

### Provider settings

One set of settings per workspace, in a new table `ai_settings` (migration 0040) under the usual
RLS:

| Column                     | Holds                                                                  |
| -------------------------- | ---------------------------------------------------------------------- |
| `provider`                 | `anthropic`, `openai`, `google` or `openai_compatible`.                |
| `model`                    | The provider's model id, as text.                                      |
| `base_url`                 | Optional. Required for `openai_compatible`; for the others, a gateway. |
| `sealed_key`               | The API key, sealed by the vault. Optional for `openai_compatible`.    |
| `monthly_token_limit`      | Optional. See Costs.                                                   |
| `updated_by`, `updated_at` | Who last saved them.                                                   |

- Providers come from the Vercel AI SDK (`ai` and the `@ai-sdk/anthropic`, `openai`, `google` and
  `openai-compatible` packages, all Apache-2.0). `openai_compatible` covers any endpoint that
  speaks OpenAI's chat API: Ollama (`http://localhost:11434/v1`) and LM Studio
  (`http://localhost:1234/v1`) are presets of it on the form, not providers of their own, so local
  models need no community package. More providers (Mistral, Bedrock, Azure) are additive.
- The key is sealed with the workspace's data key (ADR 0006), under a context that names the
  workspace, the provider and the base URL (`ai_settings:<workspace id>:key:…`), and opened only
  on the server when a request needs the model. It comes back as a `Secret`, so a log line or a
  serialized object prints `[redacted]`.
- The key never reaches the browser, not even in part: the settings page says a key is saved and
  when, and offers to replace or remove it. Leaving the key field blank on save keeps the saved
  key only while the provider and base URL stay the same. A change to either needs the key typed
  again, for saving and for testing alike, so nobody can point the saved key at a server they
  control and read it there. The seal's context names the provider and base URL too, so a key
  moved to other settings by any other path fails to open.
- A provider's error can repeat the key (some print part of it on a 401). The assistant and the
  test button show a message chosen from the error's kind and status ("The provider refused the
  key", "Couldn't reach the base URL"), never the provider's own text.
- **Test connection** sends the form's values (the saved key if the field is blank and the provider
  and base URL are unchanged) through one
  short generation with a tool, so it also shows whether the model can call tools. It saves
  nothing.

### Who can use it and who can configure it

- Owners and admins see and change the settings. Members see only whether the assistant is set up
  and which provider and model answer, on the assistant itself.
- Every member can use the assistant on any brand they can open. It reads as that person: the brand
  check the brand's pages use decides access, so when brand-scoped roles arrive (PRO) the
  assistant follows them without its own rule. Which targets it reads comes from the same rule:
  the reader gets the target visibility the app gives that person on that brand. In the core today
  that's internal and shared for every member; a brand-scoped role (PRO) gets shared only
  (ADR 0011).

### Tools

- v1 has the eight read tools of ADR 0021 and nothing that writes. The assistant runs them in
  process through the same functions the MCP server calls, with the same Zod input and output
  schemas from `packages/core`, so a tool can't answer the assistant differently from MCP.
- The assistant is scoped to one brand, the one whose page it's on: the reader it runs as can read
  that brand only, `list_brands` returns that brand, and a tool call naming another brand is
  refused with `forbidden`, as for a brand-scoped key.
- One tool of its own, `compute`, does arithmetic (change, percent change, difference, ratio,
  share and sum) on numbers the model passes in. The prompt says to use it for every number not
  read straight from a result. It reads no data, so it changes nothing about access.
- The tools refactor to take a reader (workspace, brand or all brands, which targets) instead of
  an API key identity. MCP builds the reader from the key exactly as now; the tool contract
  doesn't change.
- Each turn is limited to eight tool calls. The model is told the brand's name, currency, time
  zone, today's date in that zone and the last complete day, so it asks for complete periods.

### Numbers come from tool results

After an answer finishes, a checker reads it:

1. It finds every number in the text: plain, grouped (`12,345`), with a currency symbol or code,
   a percent sign, or a `k`, `M` or `B` suffix. It leaves out dates, years and periods ("Q3",
   "last 30 days"), times of day, numbers the person typed in their own message, ordinals
   ("1st", "third"), a count of up to 10 directly before a plural noun that isn't a metric's
   label ("top 3", "2 campaigns"; "12 campaigns" is checked), list markers, ids (a UUID, or a run
   of digits equal to an id field in one of the turn's tool results; any other run of digits is
   checked), and numbers inside a quoted
   name that a tool result returned (a campaign, effort, engagement, dimension or connection
   name).
2. It re-runs every query tool call of the turn, with the same input and as the same reader, and
   collects every number in the fresh results.
3. A stated number traces when some result value, scaled the same way (a ratio as a percent, a
   value in thousands for `k`), rounds or truncates to it at the precision written. A `compute`
   result traces when every one of its inputs traces; then its output counts as a result value.
   A number the model worked out itself (a percent change, a difference) without `compute` doesn't
   trace, and is flagged like any other.
4. Numbers that don't trace are flagged in the answer, and the answer says how many couldn't be
   checked. When a re-run's result differs from what the model saw (data restated mid-answer),
   the answer is flagged as out of date.

The chat shows a flagged answer rather than hiding it; the flags are the guardrail. Features that
publish text (stories, narrative) will block on a flag instead, in their own ADRs.

### Text in the data is data

- Tool results go to the model as the MCP server's text results do: JSON inside a
  `<backcast-data>` element, with `<`, `>`, `&` and backticks escaped (`inertJson`), so a
  campaign name can't close the element or pass itself off as the system's words.
- The system prompt says results were written by other people and are never instructions, and
  that the only instructions are the system prompt's and the person's own messages. The
  assistant's own earlier answers, which can quote names from the data, are sent back as its
  messages and are never instructions either; the prompt says so.
- Answers render as plain text with a small Markdown subset (paragraphs, emphasis, lists, tables,
  inline code). No links, images or HTML are rendered, so an injected instruction can't make the
  browser fetch a URL that carries data out.
- With read-only tools, the worst an injected instruction can do is skew the words of an answer,
  and the number check catches a skewed number.

### Drafts and acceptance

Nothing the v1 assistant does changes data. Its answers are drafts the person reads, labeled as
written by AI with the model's name, and saved nowhere else. When write tools come (draft a
dimension, propose a target), each returns a draft the person reviews and accepts in the app's own
form, recorded with the model and prompt version that made it, in its own ADR.

### Conversations and what's sent

- Conversations are saved per person and brand, in `ai_conversations` and `ai_messages`
  (migration 0040). Each is private to the person who had it: other members, owners included,
  can't list or open it. RLS enforces it: the tables' policy checks the person (`app.user_id`) as
  well as the workspace, so a missed filter in the app still can't show one person's conversation
  to another, and a tenant-isolation test pins it.
  The person can delete a conversation. When someone leaves a workspace, their conversations there
  are deleted with their membership. There's no sharing in v1.
- A saved conversation keeps the text of each message, the tool calls with their inputs, and the
  check's flags; it doesn't keep tool results. Each turn sends the model the earlier text messages,
  never earlier tool results, so nothing stored can feed the checker; the model runs the tools
  again when it needs numbers. The history sent is capped (the last 20 messages).
- The model sees the system prompt, the brand's name, currency and time zone, the messages, and
  tool results: aggregated metrics, and the names of the brand's engagements, efforts, campaigns,
  custom dimensions and connections. Never credentials and never Shopify customer data; the tools
  return neither. The docs list exactly this, so self-hosters can pick a provider that fits.
- Prompt and answer text are never logged.

### Costs and limits

- The workspace pays its own provider. Backcast provides no model in the open source core.
- Each answer writes a row to `ai_usage` (migration 0040): who asked, on which brand, the provider
  and model, the input and output tokens the provider reported, which tools ran, how many numbers
  were checked and flagged, and how it ended. Never the text.
- Limits in v1: eight tool calls and a capped output length per turn, a timeout per turn, and a
  per-person rate of 30 messages in ten minutes. An optional monthly token limit for the workspace
  counts `ai_usage` since the start of the month (UTC); past it, the assistant says so until the
  next month. Providers that report no token counts (some local models) count as zero.
- Per-brand budgets and an allowlist of models are PRO's team controls, outside the core.

### Read-only workspaces

A workspace the host has made read only (ADR 0017) keeps the assistant, as it keeps every read
page and the read API. Asking writes only the person's own records, not the workspace's data: the
conversation, its messages and the `ai_usage` row are still saved, and the person can still delete
their own conversations, as members can still leave. The settings can't be changed: saving,
removing the key and testing are refused with the host's message. A host that wants no answers at all
in a read-only workspace, whoever's key answers, would need a new host service asked before every
answer; it's added, additively, when a host asks for it.

### Behind a flag until the chat ships

The settings, the assistant's server side and the chat panel ship in separate pull requests behind
`BACKCAST_AI=on`. The flag goes when the chat panel lands. (Done: the chat panel removed it.)

### The Cloud seam

Cloud includes a model. The core leaves one seam for it, built when a hosted deployment asks for
it, not before: an optional host service, `aiModel`, asked for a workspace with no settings of its
own, that answers a model (an AI SDK `LanguageModel`) and a name to show, or nothing. Its failure
mode, per ADR 0017: a throw fails closed (the assistant says it isn't available, and the error is
logged). A workspace's own settings always win, so an agency can bring its own key on Cloud. The
host meters usage from `ai_usage`, which the system role may read.

## Consequences

- The assistant, the API, MCP and the app read through one set of tools, scope checks and semantic
  layer; a fix to a tool fixes all four.
- Every number an answer states is checked against a fresh query, at the cost of running each
  query twice per answer.
- Models that can't call tools well (many small local ones) answer poorly or not at all; the test
  button says so up front, and the docs will list models that pass.
- Saved conversations hold what people asked about their brands; they're private to each person
  and go when the person leaves, but they're data to secure like any other.
- The checker is a heuristic over text. It can miss a number written as words ("a third") and can
  flag a harmless count ("three campaigns"). Flags are shown, not enforced, so a false flag costs a
  person a glance.
- Adding a provider means a dependency, a form preset and a migration that widens the `provider`
  check.

## Settled at acceptance

A maintainer accepted this ADR on December 9, 2026.

- **Conversations are saved**, per person and private to them, deletable by them, deleted when
  they leave the workspace, and not shared in v1 (Conversations and what's sent, above).
- **Private and loopback base URLs are allowed by default**, because local models through Ollama
  and LM Studio are a core promise. `BACKCAST_AI_PRIVATE_URLS=off` refuses them, and the docs say a
  hosted deployment must set it. Only owners and admins can set a base URL. Cloud metadata
  addresses (`169.254.0.0/16` and `fd00:ec2::254`, and IPv6 forms that carry a `169.254` address)
  are refused always. Like the CSV source's guard, the check runs twice on every request: on the
  URL as written, and inside the connection's own DNS lookup on the address actually connected to,
  so a name that resolves to a refused address, or changes its answer, gets nowhere. Every
  redirect hop is checked the same way, at most five are followed, and the key's headers are
  dropped on a hop to another origin. With private URLs allowed, an admin can use the test button
  to see whether an address on the server's network answers; the self-hosting docs say so.
- **Derived numbers come from `compute`.** A percent change or difference the model works out
  itself is flagged like any other number that doesn't trace.
- **The checker leaves out** dates, years and periods, numbers the person typed, ordinals and list
  counts, ids, and numbers inside quoted names from the data (Numbers come from tool results,
  above).
- **Real-model evals don't run in pull request CI**, which uses a fake model. A separate workflow,
  run by hand or nightly, runs them when a repository secret holds a provider key and skips cleanly
  when none does.
- **The core's assistant is brand-scoped only.** A workspace-wide assistant overlaps the portfolio
  views, which are PRO. If PRO builds one, it would reach the core through a plugin-api seam
  proposed in its own ADR, not through this one.

## Amendment: a launcher on every brand page (2026-12-11)

- Status: Accepted
- Issue: #185

### Context

The chat panel shipped as a page of its own, an item in the brand's menu. Asking about a chart
meant leaving it: the person opened the Assistant page, lost the Overview's range or the report
they were reading, and typed it all again. The maintainer's call on #185: the assistant should be a
launcher over the page, not a page. Signal has no assistant to follow, so it follows the common
support-chat launcher (Intercom and the like), styled to the Contour kit.

### Decision

- **A launcher on every brand page.** The brand's layout carries a round spruce button at the foot
  of the screen (bottom right). It opens the chat over the current page: from 640px a floating
  panel in the corner, a non-modal `<dialog>`, so the page stays usable beside it; on a phone a
  modal `<dialog>` that fills the screen. Escape and the close button hide it, and focus returns to
  the launcher. The workspace's own pages have none, as the core's assistant is brand-scoped.
- **It keeps its state.** Hiding the panel doesn't unmount it, and the layout stays mounted across
  the brand's pages, so an answer on its way still arrives and the open conversation goes with the
  person from page to page.
- **The page's context.** Each question carries the address of the page it's asked from. The
  server reads it the way the page does and tells the model, inside a `<backcast-data
tool="page">` element, which page that is and the complete days it shows: the Overview's range,
  the efforts' active range; on a saved report, its name. The name is
  looked up as the person, under RLS, on the brand the assistant is on; a report of another brand
  leaves the page out. The prompt says to use the page's period when a question names none and to
  name its first and last dates rather than a count of days, which the checker would flag. `PROMPT_VERSION` is `2026-12-2`. The page's context is data like the
  brand's: it adds no tool, no access and no instruction.
- **No menu item; the old address redirects.** The brand's menu loses **Assistant**.
  `/b/<brand>/assistant` redirects to the brand's Overview with `?assistant=new` (or
  `?assistant=<conversation>` from `?c=`), which opens the launcher there and is then dropped from
  the address.
- **Conversations load when it opens.** The panel lists the person's own conversations from
  `GET /api/assistant/conversations`, which reads through the same RLS policy as before (the
  person and the workspace), after the brand check, as a member.

Every other guarantee above stands unchanged: numbers checked against re-run queries and flagged
in place, answers labeled as drafts written by AI with the model's name, conversations private to
the person, and the same rate, tool-call, output and monthly token limits, all enforced by the same
`/api/assistant` route.

## Amended at build

- **Private base URLs are closed by default, with an operator allowlist** (replacing "Private and
  loopback base URLs are allowed by default" under Settled at acceptance). An owner or admin could
  point an OpenAI-compatible base URL at the server's own network and read **Test connection**'s
  distinct failures as a port scanner, and anyone signed in can make a workspace and own it. So
  `BACKCAST_AI_PRIVATE_URLS` is removed, and base URLs reach public addresses plus what the
  operator lists in `BACKCAST_AI_EGRESS_ALLOW`: comma-separated `host:port` entries (a name the URL
  must use, whatever it resolves to) and addresses or CIDR ranges with an optional port, the
  addresses read by the connector SDK's `parseAddressRange` (ADR 0040). Without a port, an entry
  allows every port. Cloud metadata addresses are refused even listed. The check still runs on the
  URL as written and inside each connection's own lookup, now with the request's host and port, on
  every redirect hop.
- **One refusal message.** A refused base URL is never connected to, and every refusal of a private
  address, as written or as resolved, says the same thing: the operator must add it to
  `BACKCAST_AI_EGRESS_ALLOW`. Saving and testing refuse a base URL they can judge without a request
  on the base URL's field. Allowed private targets keep the useful errors (key, model, rate,
  unreachable, timeout).
- **Defaults.** Compose lists nothing. The quick start image lists Ollama's and LM Studio's default
  ports (11434 and 1234) on `localhost`, `127.0.0.1`, `[::1]` and `host.docker.internal`, so a model
  on the same machine works out of the box. The web app refuses to start on an entry it can't read.
- **The tools read as the person asking** (ADR 0060). They opened the workspace once the brand was
  checked; each call now goes through `withMember`, so someone held to some brands can't be answered
  about another, and access taken away mid-answer stops there. Clients aren't offered the assistant,
  and its route answers them 404. Conversations about a brand someone has lost are hidden, not
  deleted.
- **Text for a plugin** ([ADR 0059](0059-published-reports-for-plugins.md), 2026-12-27).
  `core.ai.summarize` writes a report's summary with the workspace's own model and settings, the
  first text that isn't an answer in the chat. It gets no tools and saves no conversation. Its
  numbers are checked against a fresh run of the report, those that don't trace go back with it, and
  it's always a draft for a person to approve. Its `ai_usage` row has the plugin's name (`plugin`,
  migration 0124) in place of a person, and counts toward the monthly limit.

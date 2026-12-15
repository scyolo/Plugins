# DSH third-party bundle API cookbook

What a hand-authored bundle needs to (a) register an extra LLM provider used from the chat window,
(b) add a settings page in the Web GUI, and (c) expose HTTP endpoints to that page.

Everything below is answered from **this running installation**, not from memory. The ground truth is
the already-installed third-party bundle `dsh-wb-hubs`, which does exactly this job.

## Version anchors and path shorthand

| Fact | Value | Verified by reading |
|---|---|---|
| DSH version | `0.2.2-rc.3` | `⟨install⟩/@deepseek-ai/dsh/package.json:5` |
| Web GUI host | `dsh-host-webserver` + `dsh-client-connection` | `⟨install⟩/@deepseek-ai/dsh-host-webserver/README.md:12`, `⟨install⟩/@deepseek-ai/dsh-client-connection/README.md:34` |
| Ground-truth bundle | `dsh-wb-hubs@1.3.0` (`lib/index.mjs` 123,275 B; `lib/client/index.js` 164,050 B) | `⟨profile⟩/node_modules/dsh-wb-hubs/package.json:5`, directory listing |
| Profile | `desktop` | `⟨profile⟩/package.json:1-2` |

Path shorthand used throughout:

- `⟨install⟩` = `D:\Develop\DeepSeek\resources\app.asar\dsh\node_modules`
- `⟨profile⟩` = `C:\Users\L\.dsh\profiles\desktop`
- `⟨skill⟩` = `⟨install⟩\@deepseek-ai\dsh-agent-preset\skills\dsh-doc`

> **Inspect-tool status.** `cordis_inspect_query` for Client `Slots.listSubTree` and `Theme.listTokens`
> both timed out in this session (three attempts each: `Client inspect query … timed out after 10000ms`),
> i.e. no page was connected to this session. Slot contracts and token names below therefore come from the
> owning packages' type declarations/READMEs and from the real bundles, not from live inspection. See
> §11 [Unverified / flagged](#11-unverified--flagged) for the exact residual gaps.

---

## 1. Bundle layout (the minimum that installs)

A bundle is a package whose `package.json` declares `dsh.bundle.patch`; patch rows insert plugin entries
(`⟨skill⟩/references/host-plugin.md:3`). A Host-only bundle needs no dependencies, install scripts, or build
tool (`⟨skill⟩/references/host-plugin.md:7-18`).

```
dsh-myprov/
├── package.json          # name, exports, dsh.bundle.patch, dsh.client, files, peerDependencies
├── cordis.patch.yml      # the bundle layer: insert rows
├── index.js              # Host half  (default export style: apply + inject + Config)
├── client.js             # Client half (hand-written, lazy factory — no build step)
├── locale/{en,zh}.json   # Plugin Manager / Settings display metadata (+ any other locales)
├── docs/DETAIL.md        # optional detail document named by meta.detail
└── icon.svg              # original artwork, ≤256 KiB
```

`cordis.patch.yml` for a bundle whose Host row is `llm-myprov` (id is also the settings namespace used
for config forms — see §1.2):

```yaml
- insert:
    - id: llm-myprov
      name: dsh-myprov
      config: {}
```

Verified pattern: `⟨profile⟩/node_modules/dsh-wb-hubs/cordis.patch.yml:1-6` inserts
`{ id: llm-wb-hubs, name: dsh-wb-hubs }`; the profile override of that row is
`⟨profile⟩/cordis.patch.yml:160-166` (`id: llm-wb-hubs`, `name: dsh-wb-hubs`, `config:` …).

> `id` matters twice: it addresses the row in the profile patch, and `SettingsForms` uses the row id as the
> settings **namespace** (`⟨install⟩/@deepseek-ai/dsh-settings/src/index.ts:311-315`
> `ns: entry.options.id as SettingsNamespace`). `llm-wb-hubs` therefore resolves its namespace to
> `llm-wb-hubs`, while the plugin hard-codes a separate constant `CODEARTS_SETTINGS_NS = "codearts"`
> and only falls back to the row id through its compat helper
> (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:2792`, `:2812-2814`).

### 1.1 package.json — the real one, annotated

Ground truth `⟨profile⟩/node_modules/dsh-wb-hubs/package.json`:

```json
{
  "name": "dsh-wb-hubs",
  "version": "1.3.0",
  "type": "module",
  "main": "lib/index.mjs",
  "bin": { "dsh-wb-hubs": "lib/bin.mjs" },
  "exports": {
    ".":                    { "default": "./lib/index.mjs" },
    "./client":             { "default": "./lib/client/index.js" },
    "./cordis.patch.yml":   "./cordis.patch.yml",
    "./package.json":       "./package.json"
  },
  "files": ["lib", "cordis.patch.yml", "README.md", "CHANGELOG.md", "INSTALL.md", "DEV.md", "LICENSE"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "inject": ["@deepseek-ai/dsh-client-ui-renderer", "@deepseek-ai/dsh-client-ui-settings-plugins",
                 "@deepseek-ai/dsh-client-ui-conversation", "@deepseek-ai/dsh-client-ui-session",
                 "@deepseek-ai/dsh-api-session-controller", "@deepseek-ai/dsh-client-locale"],
      "external": ["@deepseek-ai/dsh-client-ui-primitives"],
      "platform": "web"
    }
  },
  "peerDependencies": {
    "@deepseek-ai/cordis": "^4.0.2",
    "@deepseek-ai/dsh-atomic-write":     ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-attachment":       ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-home-paths":       ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-host-webserver":   ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-llm":              ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-llm-pi-ai":        ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-settings":         ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/schemastery": "^3.18.2",
    "react": "^18.2.0"
  }
}
```

(`:5`, `:20-24`, `:36-47`, `:48-58`, `:66-84`, `:85-96`.)

Two decisions here are load-bearing:

1. **DSH packages go in `peerDependencies`, never `dependencies`.** `⟨profile⟩/node_modules` contains **no**
   `@deepseek-ai` directory (directory listing: only `.bin`, `.pnpm`, `@local`, `argparse`, `dsh-wb-hubs`,
   `dsh-context`, `dsh-our-free-model`, `dsh-zotero-cli`, `dshmarket`, `js-yaml`, `undici`, `zod`), yet
   `lib/index.mjs:6-11` value-imports `@deepseek-ai/schemastery`, `@deepseek-ai/dsh-llm` and
   `@deepseek-ai/dsh-llm-pi-ai`. They resolve from the DSH installation because the launcher resolves the
   installation first (`⟨install⟩/@deepseek-ai/dsh/README.md:46`, and a bundle shipped with dsh "declares no
   dependencies" on them, `⟨skill⟩/references/plugin-development.md:13`).
2. **A local-directory install links the checkout**, so `files` does not filter what lands on disk
   (`⟨skill⟩/references/host-plugin.md:36`). Keep `files` correct anyway for a packed publish.

Use range style `">=0.1.2-rc.1 <0.3.0-0"` (or `engines.dsh`), not `^0.2.2-rc.3`: installation and profile startup
enforce the declared `engines.dsh` or DSH peer ranges against the running version
(`⟨install⟩/@deepseek-ai/dsh/README.md:39`, `⟨install⟩/@deepseek-ai/dsh-plugin-manager/README.md:77-83`).

### 1.2 Host entry export forms

`index.js` exports exactly one of these forms, never a mix (`⟨skill⟩/references/host-plugin.md:58-65`):

- `export function apply(ctx, config) {}` with optional `export const inject = [...]` and `export const Config`.
- a Service class as the default export.

Real bundle: `export { …, Config, apply, inject, name }` (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:3337`),
with `name = "llm-wb-hubs"` (`:2788`), `inject = ["llm"]` (`:2790`), `Config = z.object({...})` (`:2803-2811`),
`function apply(ctx, rawConfig)` (`:2815`).

---

## 2. Question 1 — registering an extra LLM provider

### 2.1 What `dsh-wb-hubs` actually imports

`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:6-11`:

```js
import z from "@deepseek-ai/schemastery";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { resolveRetryPolicy } from "@deepseek-ai/dsh-llm";
import { PiAiAdapter } from "@deepseek-ai/dsh-llm-pi-ai";
import * as settingsModule from "@deepseek-ai/dsh-settings";
```

So the exact, **profile-installable** specifiers are:

| Specifier | What it gives you | Resolves from |
|---|---|---|
| `@deepseek-ai/dsh-llm` | `LlmAdapter` (abstract base), `LlmError`, `resolveRetryPolicy`, `RetryPolicySchema`, `attributionHeaders`, `assertUsableApiKey`, `normalizeModelInfo`, all `types` | DSH installation (peer dep) |
| `@deepseek-ai/dsh-llm-pi-ai` | `PiAiAdapter`, `PiAiAdapterOptions`, `Config`, `ResolvedPiAiProviderProfile` (type), `supportedProtocols`, `recordKeyFor` | DSH installation (peer dep) |
| `@deepseek-ai/dsh-host-webserver` | (types + `ctx.webServer`) | DSH installation (peer dep) |
| `@deepseek-ai/dsh-settings` | `ctx.settings` service + types | DSH installation (peer dep) |
| `@deepseek-ai/schemastery` | `z` — the `Config` schema DSL | DSH installation (peer dep) |
| `react`, `react/jsx-runtime` | Client half only, from the browser module table | browser (`require('react')`) |

`@deepseek-ai/dsh-llm-pi-ai` exports exactly
(`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/index.ts:78-94`):

```js
export { PiAiAdapter } from './adapter.ts'
export type { PiAiAdapterOptions } from './adapter.ts'
export type { PiAiRequestHeaderContext } from './types.ts'
export { Config } from './config.ts'
export type { Options, PiAiCompatProfile, PiAiModality, PiAiModelOverride, PiAiModelProfile,
              PiAiProviderProfile, PiAiReasoningEfforts, PiAiThinkingFormat,
              ResolvedPiAiProviderProfile } from './config.ts'
export { recordKeyFor } from './auth.ts'
export { supportedProtocols } from './provider.ts'
export const name = 'llm-pi-ai'
export const inject = ['llm']
```

There is **no** `registerAdapter` free function and no Typert codegen needed: registration is a method on the
`llm` service.

### 2.2 The adapter contract (`@deepseek-ai/dsh-llm`)

`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:223-318` — verbatim signatures:

```ts
export abstract class LlmAdapter {
  providerInfo(provider: string): LlmProviderInfo                                  // { id, name }
  providerRetryPolicy(_provider: string): ResolvedRetryPolicy | undefined
  imageRequestPricing(_provider: string, _model: string): LlmImageRequestPricing | undefined
  imageRequestTarget(_provider: string, _model: string, image: ImageAttachmentRef): ImageRequestTarget
  listModels(_provider: string): Promise<readonly LlmModelInfo[]>                   // default: []
  resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>
  async prepareCall(provider: string, model: string, signal?: AbortSignal): Promise<PreparedAdapterCall>
  abstract stream(options: GenerateOptions): AsyncIterable<StreamChunk>             // the only required method
}
```

The class doc (`:217-222`) adds one hard wire rule: *"Every provider HTTP request must include
`attributionHeaders()`; prove the headers are added in the wire request or library header hook."*
`PiAiAdapter` does exactly that (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/adapter.ts:40-46`, `:267`).

Registration API (`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:408-445`):

```ts
registerAdapter(providers: string[], adapter: LlmAdapter): AdapterRegistrationHandle
```

- Throws `LlmError` code **`DUPLICATE_ADAPTER`** if any provider already has an adapter; all-or-nothing
  (`:409-410`, `:457-459`).
- Returns the disposer, plus `handle.replace(next: string[])` which atomically swaps this registration's
  route set, keeping the same adapter instance (`:324-342`, `:436-443`). `replace([])` is legal; a disposed
  handle throws `REGISTRATION_DISPOSED`.
- The registry publishes `llm/adapters-updated()` on every commit (`:483-491`, declared at
  `⟨install⟩/@deepseek-ai/dsh-llm/src/types.ts:13-31`), and providers publish
  `llm/models-updated(provider)` when their catalog changes (`types.ts:24-31`).

Configurable-provider directory (needed so settings surfaces can see/edit the route, `:502-563`):

```ts
registerConfigurableProviders(entries: readonly LlmConfigurableProvider[]): DirectoryRegistrationHandle
```

`LlmConfigurableProvider` (`types.ts:246-285`): `provider`, `displayName`, `settingsNs`, `settingsPath`,
optional `declared`, `defaultBaseURL`, `baseURLEnv`, `nativeAuth { env, oauth }`, `error`.

> **This is not optional cosmetics.** The Models settings page renders rows from this directory + settings
> documents: *"Undeclared live routes render nowhere — a route registered without a configurable-provider
> declaration has no settings address; it stays visible in pickers but not on this page's rows."*
> (`⟨install⟩/@deepseek-ai/dsh-client-ui-settings-models/README.md:148`.)

### 2.3 Path A — hand-written adapter, zero extra dependencies (recommended)

`import { LlmAdapter } from '@deepseek-ai/dsh-llm'` is enough. No pi-ai, no Typert, no profile-config edit.
Skeleton (plain JS, ESM):

```js
// index.js — Host half
import { LlmAdapter, LlmError, attributionHeaders } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'

export const name = 'llm-myprov'
export const inject = ['llm']                 // register only after the llm service exists

const PROVIDER = 'myprov'                     // becomes GenerateOptions.provider

/** Config: only fields a settings form may write need .volatile(). */
export const Config = z.object({
  baseURL: z.string().default('https://api.example.com/v1').volatile()
    .description('Endpoint of the MyProv gateway'),
  enabledModels: z.array(z.string()).volatile()
    .description('Model ids offered in the pickers (empty means every model)'),
})

/** Static catalog this adapter advertises. Replace with a fetched catalog if you need one. */
const CATALOG = [
  { id: 'myprov-large', name: 'MyProv Large', contextWindow: 200_000, maxTokens: 32_000,
    input: ['text', 'image'], efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
  { id: 'myprov-fast',  name: 'MyProv Fast',  contextWindow: 128_000, maxTokens: 8_192,
    input: ['text'], efforts: [] },
]

class MyProvAdapter extends LlmAdapter {
  /** Selector label; must echo the route id. */
  providerInfo(provider) { return { id: provider, name: 'MyProv' } }

  /** Model catalog the GUI selector reads. MUST be implemented for GUI use. */
  async listModels(provider) {
    const enabled = this.visibleIds()
    return CATALOG.filter(m => enabled.length === 0 || enabled.includes(m.id))
      .map(m => ({ provider, id: m.id, name: m.name, inputModalities: [...m.input] }))
  }

  /** Exact-model metadata: capacity, output default, reasoning efforts, modalities. */
  async resolveModel(provider, model) {
    const m = CATALOG.find(entry => entry.id === model)
    if (m === undefined) throw new LlmError(`unknown model "${model}"`, 'UNKNOWN_MODEL')
    return {
      provider, id: m.id, name: m.name,
      inputModalities: [...m.input],
      context: { contextWindow: m.contextWindow },
      defaultMaxTokens: m.maxTokens,
      ...m.efforts.length === 0 ? {} : {
        reasoning: { efforts: m.efforts.map(e => ({ id: e.id, name: e.name })) },
      },
    }
  }

  /** One provider attempt. Chunk protocol: StreamChunk (see dsh-llm/src/types.ts:496-508). */
  async *stream(options) {
    const headers = { 'content-type': 'application/json', ...attributionHeaders() }
    const res = await fetch(`${this.baseURL()}/chat/completions`, {
      method: 'POST', headers,
      body: JSON.stringify({
        model: options.model,
        messages: options.messages,               // already provider-neutral content blocks
        stream: true,
        ...options.temperature === undefined ? {} : { temperature: options.temperature },
        ...options.maxTokens === undefined ? {} : { max_tokens: options.maxTokens },
      }),
      signal: options.signal,
    })
    if (!res.ok) {
      throw new LlmError(`myprov HTTP ${res.status}`, `HTTP_${res.status}`)   // codes: HTTP_<status>
    }
    // Minimal manual SSE loop; index correlates block-start / deltas / block-end.
    let index = 0, open = false
    for await (const line of sseLines(res.body)) {
      if (!line.startsWith('data: ')) continue
      const payload = line.slice(6)
      if (payload === '[DONE]') break
      const evt = JSON.parse(payload)
      const delta = evt.choices?.[0]?.delta
      if (delta?.content) {
        if (!open) { yield { type: 'block-start', index, blockType: 'text' }; open = true }
        yield { type: 'text-delta', index, text: delta.content }
      }
    }
    if (open) yield { type: 'block-end', index, block: { type: 'text', text: '' } }
    yield { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } }
    yield { type: 'finish', reason: { kind: 'stop' } }   // exactly one terminal finish, nothing after
  }
}

/** Build one adapter instance for the plugin instance; the route set is registered once. */
export function apply(ctx, config) {
  const adapter = new MyProvAdapter()
  adapter.baseURL = () => config.baseURL.get()          // volatile field: read current value
  adapter.visibleIds = () => config.enabledModels.get()

  ctx.effect(() => {
    const dispose = ctx.llm.registerAdapter([PROVIDER], adapter)
    return () => dispose()
  }, 'llm-myprov: adapter')

  ctx.effect(() => ctx.llm.registerConfigurableProviders([{
    provider: PROVIDER,
    displayName: 'MyProv',
    settingsNs: ctx.fiber.entry?.options.id ?? 'llm-myprov',   // the Loader row id = settings namespace
    settingsPath: [],                                          // whole section is this provider's profile
    declared: true,                                            // pi-ai ships nothing under this key
    defaultBaseURL: 'https://api.example.com/v1',
  }]), 'llm-myprov: directory')
}
```

Rules the skeleton encodes, with sources:

- `stream()` is the only required method; every other method has a working default
  (`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:223-318`).
- The base `listModels()` returns `[]`, and *the GUI requires catalog membership for selection and
  submission* — adapters intended for GUI use **must** implement it (`⟨install⟩/@deepseek-ai/dsh-llm/README.md:28`).
- Chunk protocol: `block-start` / `text-delta` / `reasoning-delta` / `tool-call-delta` / `block-end` /
  `usage` / terminal `finish`; usage precedes finish, tool arguments stay raw JSON strings, nothing follows
  finish (`⟨install⟩/@deepseek-ai/dsh-llm/src/types.ts:488-508`).
- Adapter throws are normalized to a terminal error/aborted finish by the runtime
  (`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:1202-1211`), so throwing `LlmError` is the supported failure path.
- Response uses `LlmResolvedModelInfo` = `LlmModelInfo` + `context.contextWindow` + `defaultMaxTokens` +
  `reasoning.efforts` + `systemPromptUpdate` + `toolUpdate` (`types.ts:453-465`, `:413-432`).
- `providerInfo` must return an `id` equal to the route and a non-empty `name`, else registration throws
  `INVALID_ADAPTER` (`index.ts:460-463`).

### 2.4 Path B — reuse `PiAiAdapter` (what `dsh-wb-hubs` does)

`PiAiAdapter` is a full multi-provider adapter; a third-party plugin supplies the profiles. Constructor option
shape (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/adapter.ts:87-147`):

```ts
new PiAiAdapter({
  profiles: () => ReadonlyMap<string, ResolvedPiAiProviderProfile>,
  resolveApiKey: (provider, profile) => Promise<string | undefined>,
  auth: { credentials: CredentialStore, authContext: AuthContext },   // required, not optional
  prepareHeaders?: (request, headers) => Headers,
  resolveAttachments?: () => AttachmentStore | undefined,
  resolveImageAccess?: (attachments, ref) => ImageAttachmentAccess | undefined,
  onReplayDegrade?, onThinkingOmitted?,
})
```

`dsh-wb-hubs` builds its own provider descriptor and profile, then subclasses to narrow the offered models
(`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:725-772`, `:775-795`):

```js
const provider = {
  ...createProvider({                     // pi-ai's own provider helper, vendored in the bundle
    id: CODEARTS_PROVIDER, name: 'CodeArts',
    auth: { apiKey: { name: 'CodeArts token', async resolve({ credential }) {
      const apiKey = credential?.key
      return apiKey === undefined || apiKey.length === 0 ? undefined : { auth: { apiKey }, source: 'CodeArts' }
    } } },
    models: buildModels(),                // pi-ai Model descriptors
    api: openAICompletionsApi(),          // lazy import of pi-ai's OpenAI-completions API impl
  }),
  getModels: () => buildModels(),         // re-read the catalog on each call
}
const profile = {
  provider: CODEARTS_PROVIDER, displayName: 'CodeArts',
  streamIdleTimeoutMs, retryPolicy: resolveRetryPolicy(undefined, 'dsh-wb-hubs retryPolicy'),
  configuredMaxTokens: new Map(), modelErrors: new Map(), ...REQUEST_IMAGE_BUDGETS,
  piProvider: provider,
}
// profiles() returns a new Map identity whenever the catalog changed → PiAiAdapter rebuilds its snapshot
return { adapter: new CodeArtsPiAiAdapter(catalog, enabledModels, { profiles: () => profiles,
  auth: INERT_AUTH, resolveApiKey: async () => shim.token() }), invalidate() { profiles = … } }
```

and registers it (`:3300-3322`):

```js
releaseAdapter   = ctx.llm.registerAdapter([CODEARTS_PROVIDER], codearts.adapter)
releaseDirectory = ctx.llm.registerConfigurableProviders([{
  provider: CODEARTS_PROVIDER, displayName: 'CodeArts',
  settingsNs: settingsCompatNamespace(ctx), settingsPath: [], declared: false,
}])
```

Model descriptor fields the pi-ai path uses (`lib/index.mjs:711-723`): `id`, `name`, `api`,
`provider`, `baseUrl`, `input: ['text','image'|'text']`, `reasoning`, optional `thinkingLevelMap`,
`cost`, `contextWindow`, `maxTokens`. Its `thinkingFields()` helper (`:698-707`) pins *unsupported* reasoning
levels to `null` because pi-ai treats a missing entry as supported.

**Cost of Path B:** `ResolvedPiAiProviderProfile.piProvider` is a pi-ai `Provider` object, and the profile
type's `models` come from it (`adapter.ts:302-311`). So Path B drags in `@earendil-works/pi-ai@1.3.0`, which
exists in the installation (`⟨install⟩/@earendil-works/pi-ai/package.json:2-3`) but is *not* a peer dep of
`@deepseek-ai/dsh-llm-pi-ai` (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/package.json:45-50` — it is a plain
`dependencies` entry). `dsh-wb-hubs` sidesteps the question by vendoring pi-ai into `lib/` and probing its
version at runtime (`lib/index.mjs:797-819`). Unless you need pi-ai's provider catalogs/wire dialects,
prefer Path A.

### 2.5 How models reach the model selector, and how to update them at runtime

- The selector reads the adapter's *advertised catalog*: `listModels(provider)` → `LlmModelInfo[]`
  (`⟨install⟩/@deepseek-ai/dsh-llm/README.md:28`, `types.ts:368-385`). Catalog membership is advisory for
  routing but required for GUI selection/submission.
- Exact capabilities come from `resolveModel(provider, model)` / `prepareCall`
  (`index.ts:288-310`, `:963-1033`).
- **Yes, the model list can be replaced later.** Two mechanisms:
  1. Same adapter instance, a fresh `profiles()` result: `PiAiAdapter.current()` memoizes by *identity* of
     the profiles map, so returning a new `Map` rebuilds the collection without re-registering
     (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/adapter.ts:296-311`; `dsh-wb-hubs`' `invalidate()` at
     `lib/index.mjs:768-770`). A hand-written adapter just returns fresh `listModels` results — no caching
     is imposed on you.
  2. Route-set change (providers added/removed) → `registration.replace([...])`, or a first
     `registerAdapter` once profiles exist. That is how `llm-pi-ai` supports a dormant mount that activates
     from settings (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/index.ts:313-338`), and it re-applies on
     `loader/volatile-update` (`:340-346`).
- Announce catalog changes with `ctx.emit('llm/models-updated', provider)`; consumers then reload
  `listModels()` (`⟨install⟩/@deepseek-ai/dsh-llm/src/types.ts:24-31`). The registry itself announces
  topology changes with `llm/adapters-updated` (`:13-31`). (`dsh-wb-hubs` does not emit
  `llm/models-updated`; its hourly discovery mutates the catalog behind a stable adapter, and its card
  refreshes through its own HTTP route. Emitting the event is the documented way for other surfaces to
  notice.)

### 2.5.1 Reasoning efforts: the exact contract (verified against the 0.2.2-rc.5 build)

The composer's 思考档位 / effort control is **not** drawn by the plugin. It is drawn from the exact-model
metadata the adapter returns, and the failure modes are asymmetric — worth pinning down, because getting
this wrong makes the whole provider vanish from the picker:

| Plugin returns | Host behaviour | UI |
|---|---|---|
| no `reasoning` field | legal, no validation | **no effort row at all** — the submenu has no entry point |
| `reasoning.efforts: []` | `INVALID_MODEL_REASONING` thrown by `normalizeModelInfo` | **the entire provider group disappears** |
| `reasoning.efforts: [...]` | capabilities published per model | effort row appears; default taken from `defaultEffort` |

- Render gate: `ModelSelect.tsx:129` (`currentChoice?.model.reasoning`) then `:498-504` draws the effort row
  only when it is not `undefined`; `:138-149` builds the choices and `:628-629` renders `empty.efforts` when
  the list is empty (unreachable in practice, because the host rejects an empty list first).
- Validation: `dsh-llm/src/index.ts:858-900` — `efforts.length === 0` throws `INVALID_MODEL_REASONING`; each
  `id` must be a non-empty unique string, `name` non-empty, `defaultEffort` must be one of the ids.
- Blast radius: `dsh-api-session-controller/src/catalog.ts:25-64` wraps the *provider* in try/catch while the
  per-model `Promise.all(models.map(...))` has no per-model catch, so one bad model takes the whole group
  down to `failures[]`.
- No fixed vocabulary: `dsh-llm/src/brand.ts:66-76` — `ReasoningEffortId` is a branded string, no validation.
  Only the *upper* end matters: `resolveCallWithInfo` (`index.ts:944-955`) rejects an effort the adapter did
  not advertise with `UNSUPPORTED_REASONING_EFFORT`.
- `session.modelCatalog` applies **no filtering** (`dsh-api-session-controller/src/index.ts:343-346` →
  `buildModelCatalog(this.ctx)`): not by session routing, not by `enabledModels`, and it does not require a
  `registerConfigurableProviders` declaration (that only decides whether the provider has a Settings card).
- `ctx.emit('llm/models-updated', provider)` is wired end to end: allow-listed in
  `dsh-api-remotes/src/remote-events.ts:48`, relayed by `dsh-api-remotes/src/index.ts:52-58`, and the client
  already listens (`dsh-client-ui-model-selection/src/client/service.ts:54-58` → `catalog.refresh()`). A
  catalog fixed at runtime therefore reaches an already-open GUI **without a reload**.
- `resolveModel(provider, model, signal)` really is called with a `signal` (`dsh-llm/src/index.ts:775-790`);
  an adapter that ignores the third parameter is safe, it just gives up cancellation.

**Practical rule for this plugin**: publish `reasoning` only when upstream's `thinking-variants` actually
answered for that model, never publish an empty `efforts` array, and keep the learned table across restarts
— the selector disappears the moment the catalog is a seed placeholder, which is what happens on a cold
start with expired credentials.
### 2.6 Adapter registration collision

- Second registration for the same provider id fails **all-or-nothing** with `LlmError` `DUPLICATE_ADAPTER`
  (`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:409-410`, `:452-474`).
- A plugin whose `apply` throws fails plugin loading: *"registering a route another adapter already owns
  fails plugin loading"* (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/README.md:34`).
- `replace` is the safe path: the candidate set is validated in full first and a conflict leaves the
  previous routes serving (`index.ts:436-443`; `llm-pi-ai/src/index.ts:271-285` documents the same atomic
  discipline for the directory).
- Also colliding: `DUPLICATE_DIRECTORY` for a configurable-provider entry another registration already
  declares (`index.ts:530-533`).

`dsh-wb-hubs` defends against it by registering only when the shim is ready and cleaning both handles up in
`finally`/`ctx.effect` (`lib/index.mjs:3306-3331`).

---

## 3. Question 2 — HTTP endpoints for the client page

### 3.1 Route registration shape (`ctx.webServer`)

`⟨install⟩/@deepseek-ai/dsh-host-webserver/src/index.ts:48-82` — the exact interfaces:

```ts
export type WebRouteKind = 'exact' | 'prefix'

export interface WebRoute {
  kind: WebRouteKind
  path: string                                       // absolute pathname, no trailing slash
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

export type WebResource = (request: Request, peer?: PeerScope) => Promise<Response>

export interface WebResourceRoute { kind: WebRouteKind; path: string; resource: WebResource }

export interface WebUpgradeRoute { path: string; handler: (req, socket: Duplex, head: Buffer) => void | Promise<void> }
```

- `register(route)` / `registerUpgrade(route)` return a disposer; a duplicate path within either table throws
  (`⟨install⟩/…/dsh-host-webserver/README.md:61`).
- Matching order: **exact over the whole table → longest prefix → the fallback** (`README.md:61`).
- There is exactly one fallback seat, owned in the shipped Web composition by the SPA dist server
  (`README.md:65-67`). Never claim it.
- `resource(...)` is the Fetch-style alternative: only GET/HEAD reach it over HTTP, other methods get 405
  (`README.md:63`).
- `ctx.webServer.port`, `.host`, `.protocol`, `.getOrigin()` (`README.md:39`).

How `dsh-wb-hubs` uses it — 15 exact routes, all under `/api/wbhubs/…`
(`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:1563-1607` constants, `:2532-2635` registrations):

```js
ctx.effect(() => {
  const disposeStatus = ctx.webServer.register({
    kind: "exact",
    path: "/api/wbhubs/status",
    handler: statusHandler(deps),
  })
  // … 14 more …
  return () => { disposeStatus(); /* … */ }
}, "dsh-wb-hubs: Web status route")
```

and the mount point is an injection so the plugin still loads without a Web server
(`lib/index.mjs:3097`):

```js
ctx.inject(["webServer"], (webCtx) => registerCodeArtsStatusRoute(webCtx, { … }))
```

Handler shape (`lib/index.mjs:1699-1709`, `:1928-1944`):

```js
function json(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) })
  res.end(payload)
}
function loopbackRequest(req) {
  return hostIsLoopback(req.headers.host) && originIsLoopback(req.headers.origin)
}

function statusHandler(deps) {
  return async (req, res) => {
    if (req.method !== "GET") { json(res, 405, { error: "method not allowed" }); return }
    if (!loopbackRequest(req)) { json(res, 403, { error: "request-not-trusted" }); return }
    try { json(res, 200, await buildStatus(deps, …)) } catch (error) { json(res, 500, { error: safeMessage(error) }) }
  }
}
```

### 3.2 Is it `@Remote`/Typert?

**No.** `dsh-wb-hubs` uses raw `node:http` handlers on `ctx.webServer.register`. Its only Typert-adjacent
import is `resolveRetryPolicy` from `@deepseek-ai/dsh-llm` (`lib/index.mjs:9`) — no `@Remote` decorators, no
generated client. `@Remote` is how `dsh-llm`, `dsh-settings`, `pluginManager` etc. expose *their* methods over
the `/api/remote.mux` bridge (`⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:497`, `:569`), and Typert codegen is
per-package build tooling (`⟨install⟩/@deepseek-ai/dsh-client-modules/README.md:34-55` for the client side).
For an HTTP endpoint from a third-party bundle, plain route registration is the supported, documented path.

### 3.3 Reaching the route from the browser, and what authentication applies

- the page is same-origin with the host, so the Client simply does
  `fetch('/api/wbhubs/status', { headers: { Accept: 'application/json' } })`
  (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/client/index.js:1186`), plus POST/DELETE variants (`:1051`, `:1225`,
  `:1250`).
- Cookies do not need to be spelled out: `fetch` defaults to `credentials: 'same-origin'`, so the
  browser-session cookie set by `Connection` rides along on same-origin requests. `Connection` writes it as
  host-only `Path=/`, `HttpOnly`, `SameSite=Strict` (`⟨install⟩/@deepseek-ai/dsh-client-connection/README.md:41-45`).
- **The host does not authenticate plugin routes.** The webserver has *"no server-wide authentication or
  origin policy — route owners such as `dsh-client-connection` enforce their own request policy"*
  (`⟨install⟩/@deepseek-ai/dsh-host-webserver/README.md:132`), and `Connection` owns only its own `/api`
  bridge (`⟨install⟩/…/dsh-client-connection/README.md:34`). Because matching prefers exact routes over
  prefixes (`dsh-host-webserver/README.md:61`), `/api/myprov/status` (exact) is served by **your** handler and
  never reaches the connection's `/api` bridge.
- Consequently: implement your own check. `dsh-wb-hubs` requires a loopback `Host` **and** a loopback
  `Origin` on every route (`lib/index.mjs:1707-1709`, applied at `:1934`, `:2017`, `:2036`, …), and its
  literal-mode shim additionally requires a per-process random token compared with `timingSafeEqual`
  (`:7`, `:1097`, `:1115-1119`). Remember the caveat that a non-loopback bind exposes unprotected routes
  (`dsh-host-webserver/README.md:132`).

> **`authenticatedUrl`:** searched for (`grep` over both codearts bundles) — **no such API or identifier
> exists** in this version's webServer/connection surface. What exists is the browser-token *index* exchange
> (`GET /?token=…` → signed cookie) owned by `Connection` (`dsh-client-connection/README.md:41`). Do not
> design against an `authenticatedUrl()` helper.

### 3.4 Skeleton

```js
function registerRoutes(ctx, deps) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      const disposers = [
        webCtx.webServer.register({ kind: 'exact', path: '/api/myprov/status', handler: statusHandler(deps) }),
        webCtx.webServer.register({ kind: 'exact', path: '/api/myprov/models', handler: modelsHandler(deps) }),
        webCtx.webServer.register({ kind: 'prefix', path: '/api/myprov/account', handler: accountHandler(deps) }),
      ]
      return () => { for (const dispose of disposers) dispose() }
    }, 'llm-myprov: Web routes')
  })
}
```

---

## 4. Question 3 — the Client bundle contract (no build step)

### 4.1 The lazy module/factory shape

Minimal reference, `⟨skill⟩/templates/decoration/client.js:1-22`:

```js
window.__ModuleLoader__.load({
  id: '@local/my-decoration',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    function Decoration() { return h('svg', { … }) }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'my-decoration', order: 5,
        }, Decoration))
      },
    }
  },
})
```

Real bundle outer wrapper, `⟨profile⟩/node_modules/dsh-wb-hubs/lib/client/index.js:1-10` and tail
`:3459-3465`:

```js
window.__ModuleLoader__.load({
  id: "dsh-wb-hubs",
  factory(require) {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" })
    let react = require("react")
    let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives")
    let react_jsx_runtime = require("react/jsx-runtime")
    …
    exports.apply  = apply
    exports.inject = inject
    exports.name   = name
    return module.exports
  },
})
```

with `const name = "dsh-wb-hubs-client"` and `const inject = ["slots", "locale"]` (`:3323-3324`).

Contract facts:

- `id` **must equal the package name** (`⟨skill⟩/references/ui-plugin.md:9`) — the module system records a
  row per package name (`⟨install⟩/@deepseek-ai/dsh-client-modules/README.md:43`, `:81`).
- `factory(require)` returns the plugin's module exports: `{ name?, inject?, apply(ctx) }` (either a returned
  object as in the template, or `module.exports` as in the real bundle).
- `require('react')` and `require('react/jsx-runtime')` come from the frozen platform module table; **no
  duplicate React** is allowed (`ui-plugin.md:9`, `dsh-client-modules/README.md:55`).
- Any non-baseline module request must be declared in `dsh.client.external` as an exact request such as
  `@deepseek-ai/dsh-client-ui-primitives` (`⟨profile⟩/…/package.json:79-81`,
  `⟨install⟩/@deepseek-ai/dsh-package-manifest/src/types.ts:94-99`).
- Executing the bundle only *registers* the factory; module-body side effects run at first materialization
  (`dsh-client-modules/README.md:12`, `:77`). Keep `apply` free of side effects and register everything
  through `ctx.effect` (`ui-plugin.md:13`).
- A hand-written file needs no build step: the host serves the package's `./client` export as-is
  (`dsh-client-modules/README.md:59` is about the DSH repo's own build; a third-party bundle simply ships
  its bundle file).

### 4.2 `dsh.client` fields (all of them)

`⟨install⟩/@deepseek-ai/dsh-package-manifest/src/types.ts:86-100`:

```ts
export interface DshClientManifest {
  platform: string        // required; the Web consumer selects 'web'
  inject?: string[]       // INFORMATIONAL package-name dependencies, not Cordis service injection
  immediately?: boolean   // boot phase-one registration barrier; absent = shared application batch
  external?: string[]     // exact module-table requests beyond the client baseline
}
```

Note there is **no `client` field**: the bundle path is the package `exports` subpath `./client`
(`⟨install⟩/…/dsh-client-modules/README.md:34`; `⟨profile⟩/…/package.json:41-44`;
`⟨profile⟩/…/dsh-wb-hubs/cordis.patch.yml` is unrelated to it). `⟨skill⟩/templates/decoration/package.json:6-20`
shows the same thing in miniature (`"./client": "./client.js"` + `dsh.client = { platform, immediately, inject }`).

`dsh-wb-hubs` chooses `platform: 'web'`, no `immediately` (so it joins the shared application batch), and six
`inject` package names that document which surfaces it expects to exist.

### 4.3 What `ctx` offers in the Client half

The factory receives a Cordis Client `ctx`; the services the bundle lists in its own `inject` are available in
`apply`. Verified service usage in the real bundle:

| Call | Meaning | Source |
|---|---|---|
| `ctx.slots.inject(slotName, () => ctx.slots.register(…) )` | wait for a slot to be declared, then register | `client/index.js:3350`, `:3365`, `:3388`, `:3406` |
| `ctx.slots.register(options, Component)` | register an entry | `:3350-3354` |
| `ctx.locale.register(ns, { zh, en })` / `ctx.locale.bind(ns)` | dictionaries + bound `t` | `:3345-3349` |
| `ctx.effect(fn, label)` | owned resource with cleanup | `:3345`, `:3436` |
| `ctx.get('layout')` | optional service, `undefined` rather than throwing | `:3338`, `:3432` |
| `fetch('/api/…')` | same-origin Host call | `:1186` |

Importing the layout service in `inject` would make the whole plugin wait for it; the bundle deliberately
soft-reads it (`client/index.js:3331-3342` comment: "故意不写进 inject —— 依赖缺失会让 apply 整个不跑").

---

## 5. Question 4 — Settings page registration

### 5.1 `settings.section` — the shell's section list

Declared by the settings domain base (`⟨install⟩/@deepseek-ai/dsh-client-ui-settings/src/client/contract/slots.ts:57`):

```ts
'settings.section': { kind: 'list'; scope: 'root'; owner: SettingsSectionOwnerProps }
```

Owner props (`:134-137`):

```ts
export interface SettingsSectionOwnerProps {
  /** Close the settings panel (the shell owns the open state). */
  close: () => void
}
```

Options come from the contract comment (`:47-56`): `id` (section key, drives `only` filtering), `order` (nav
position), `label` (registrant-localized display text). A matching optional icon registers into
`settings.section.icon` with the *same* `id` and receives `{ size, active }` (`:58-65`, `:139-145`).

Navigation labels may be locale-following thunks resolved through `resolveSlotLabel`
(`⟨install⟩/@deepseek-ai/dsh-client-ui-settings-general/README.md:80`).

Skeleton for a third-party settings page:

```js
ctx.slots.inject('settings.section', () => ctx.slots.register({
  name: 'settings.section',
  id: 'myprov',
  order: 60,
  label: () => t('sectionLabel'),   // thunk → follows the active locale
  locale: 'settings.myprov',        // injects the framework `t` seat into props
  inject: () => ({ t }),            // extra props merged with the owner props
}, MyProvSettingsPage))
// MyProvSettingsPage({ close, t }) — close closes the panel, t translates
```

### 5.2 What `dsh-wb-hubs` actually registers (and why it differs)

`dsh-wb-hubs` does **not** register `settings.section`. It registers the bundle's own configuration page on
the sidebar Plugins page (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/client/index.js:3343-3354`):

```js
const namespace = "settings.codearts"
ctx.effect(() => ctx.locale.register(namespace, { zh, en }), "dsh-wb-hubs: settings copy")
const t = ctx.locale.bind(namespace)
ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
  name: "plugins.bundle.config",
  key: "dsh-wb-hubs",          // keyed by the BUNDLE PACKAGE NAME
  locale: namespace,
}, () => React.createElement(CodeArtsPluginCard, { t })))
```

`plugins.bundle.config` is keyed by package name and shows on that bundle's page between description and rows
(`⟨install⟩/@deepseek-ai/dsh-client-ui-plugin-manager/README.md:89`, `:153`). The same page also exposes
`plugins.item` (official plugin list entry, labelled by `label`) and `plugins.row.config` (keyed
`<package name>#<row id>`), with a copy-paste sample (`README.md:90-99`).

**Which to choose**

| Goal | Slot | Registration options |
|---|---|---|
| A page in the Settings dialog's navigation | `settings.section` | `id`, `order`, `label` (+ optional `settings.section.icon` with same `id`) |
| A page under Settings → Built-in plugins | `settings.plugins.tab` | `id`, `order`, `label` |
| One preference row inside General | `settings.general.item` | `id`, `order` (no `label`; the row draws its own) |
| This bundle's configuration on the **Plugins** page | `plugins.bundle.config` | `key: '<package name>'` |
| One row's configuration | `plugins.row.config` | `key: '<pkg>#<row id>'` |
| Extra UI on a provider card in the Models section | `settings.models.provider-card` | `key: <settingsNs>` |

(`⟨install⟩/…/dsh-client-ui-settings/src/client/contract/slots.ts:57-100`; `ui-settings-plugins/README.md:30`;
`ui-plugin-manager/README.md:89-99`.)

### 5.3 `settings.models.provider-card` — the better fit for provider UI

`⟨install⟩/@deepseek-ai/dsh-client-ui-settings-models/src/client/slot-contract.ts:33`, `:44-52`:

```ts
'settings.models.provider-card': { kind: 'keyed'; scope: 'root'; owner: ProviderCardExtrasOwnerProps }

export interface ProviderCardExtrasOwnerProps {
  provider: ProviderDirectoryEntry   // route id, display name, settings address, live state
  configured: boolean                // any layer configures it; false on the add-provider draft
  keyConfigured: boolean             // the row's referenced api-key credential is confirmed configured
}
```

Dispatch: *"`settings.models.provider-card` is keyed by the row's owning settings namespace
(`ProviderDirectoryEntry.settingsNs`): an adapter family's companion plugin registers one entry under the
family's namespace and receives every card of that family — shipped, added, and hand-declared rows alike"*
(`slot-contract.ts:1-18`). It fires on every card that renders a directory row, including the
add-provider draft card; a hand-declared *draft* has no directory row yet, so it dispatches nothing until saved.

So for the provider bundle in this task: register **both**

```js
ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
  name: 'settings.models.provider-card',
  key: 'llm-myprov',        // === the Host row id === the configurable-provider settingsNs
  locale: 'settings.myprov',
}, MyProvCard))             // MyProvCard({ provider, configured, keyConfigured, t })
```

and, if the plugin also wants a first-class Settings page, a `settings.section` entry. Registering only
`plugins.bundle.config` (the codearts approach) puts the card on the Plugins page instead of the Models page.
Mixing `plugins.bundle.config` **and** a `settings.section` is legal (different surfaces).

---

## 6. Question 5 — localization and theme

### 6.1 Routing UI strings through the Client locale service

`⟨install⟩/@deepseek-ai/dsh-client-locale/README.md:40`:

- register a typed namespace: `ctx.locale.register(ns, { zh, en, ja })` — **both `zh` and `en` are required**
  baselines; additional locale ids are optional and checked against the same keys.
- translate: `ctx.locale.bind(ns)` returns a stable `t` per namespace, or use the framework-injected `t` seat
  by passing `locale: ns` in the slot registration.
- resolve package text: `ctx.locale.resolveText(text)` for `LocalizedText` values (plugin titles etc.).
- registration must be owned: `ctx.effect(() => ctx.locale.register(ns, { zh, en }), 'label')`
  (`⟨profile⟩/…/client/index.js:3345-3348`).
- slot-rendered copy follows a live language switch without a reload; text captured at registration
  time does not (`dsh-client-locale/README.md:139`). Hence the `label: () => t('…')` thunk.
- optional language packs: `ctx.locale.addLanguage({ id: 'it', label: 'Italiano', fallback: 'en' })`
  (`README.md:46-66`) — needed only to *add a language*, not to ship translations.

Also localize the bundle's own display metadata through `locale/<lang>.json`:
`{ "meta": { "title": …, "description": …, "detail": "docs/DETAIL.md" } }`
(`⟨skill⟩/references/host-plugin.md:31-49`).

### 6.2 Theme tokens (`--dsw-*`)

The token sheets are the sole color authority (`⟨install⟩/@deepseek-ai/dsh-client-ui-theme/README.md:138`).
Every alias is declared for both palettes: light on `body`, dark on `body[data-ds-dark-theme]`
(`⟨install⟩/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css:176`, `:328`). Radius scale and the
settings-card material aliases live in `base.css:18-24`, `:32-33`.

Tokens that matter for a card/settings page (light value → dark value; both verified in the two blocks):

| Token | Light | Dark | Use |
|---|---|---|---|
| `--dsw-alias-settings-card-fill` | `= --dsw-alias-bg-layer-2` | same alias | settings-card surface (`base.css:32`) |
| `--dsw-alias-settings-card-stroke` | `= --dsw-alias-border-l4` | same alias | settings-card border (`base.css:33`) |
| `--dsw-alias-bg-base` | neutral-bluish-00 | neutral-bluish-950 | page canvas (`design-platform.css:177`, `:329`) |
| `--dsw-alias-bg-layer-1/2/3` | bluish-00 ×3 | 875 / 850 / 800 | layered card fills (`:181-183`, `:333-335`) |
| `--dsw-alias-border-l1` | `rgba(0,0,0,.04)` | `rgba(255,255,255,.06)` | hairline separators (`:195`, `:347`) |
| `--dsw-alias-border-l2` | `rgba(0,0,0,.10)` | `rgba(255,255,255,.12)` | default card border (`:197`, `:349`) |
| `--dsw-alias-border-l3` | `rgba(0,0,0,.12)` | `rgba(255,255,255,.16)` | stronger border (`:198`, `:350`) |
| `--dsw-alias-border-l4` | `rgba(0,0,0,.16)` | `rgba(255,255,255,.20)` | settings-card stroke (`:199`, `:351`) |
| `--dsw-alias-border-selected` | bluish-400 | bluish-400 | selected choice cards (`:200`, `:352`) |
| `--dsw-alias-label-primary` | bluish-1000 | bluish-50 | main text (`:259`, `:411`) |
| `--dsw-alias-label-secondary` | bluish-700 | bluish-300 | secondary text (`:260`, `:412`) |
| `--dsw-alias-label-tertiary` | bluish-600 | bluish-400 | meta/hint text (`:262`, `:414`) |
| `--dsw-alias-label-caption` | bluish-400 | bluish-600 | captions (`:250`, `:402`) |
| `--dsw-alias-label-on-color` | bluish-00 | bluish-00 | ink on saturated fills (`:254`, `:406`) |
| `--dsw-alias-label-dimmed` | bluish-200 | bluish-750 | disabled text (`:253`, `:405`) |
| `--dsw-alias-interactive-bg-hover` | `rgba(38,49,72,.06)` | `rgba(255,255,255,.08)` | row hover (`:242`, `:394`) |
| `--dsw-alias-interactive-bg-active` | `rgba(38,49,72,.10)` | `rgba(255,255,255,.14)` | pressed (`:238`, `:390`) |
| `--dsw-alias-state-success-primary` | green-500 | green-500 | success (`:291`, `:443`) |
| `--dsw-alias-state-warn-primary` / `-label` | amber-500 / amber-600 | amber-500 / amber-600 | warning (`:294-295`, `:446-447`) |
| `--dsw-alias-state-error-primary` | red-600 | red-400 | error (`:288`, `:440`) |
| `--dsw-alias-state-business-primary` | deepseek-500 | deepseek-400 | brand-blue accent (`:277`, `:429`) |
| `--dsw-alias-state-done-primary` | violet-600 | violet-400 | finished/completed (`:287`, `:439`) |
| `--dsw-alias-state-idle-primary` | neutral-300 | neutral-600 | idle dot (`:290`, `:442`) |
| `--dsw-alias-link` | deepseek-500 | deepseek-400 | links (`:264`, `:416`) |
| `--dsw-alias-card-fill` / `-hover` | neutral-50 / 100 | neutral-850 / 800 | generic cards (`:220-221`, `:372-373`) |
| `--dsw-alias-toast-bg/-label/-action` | bluish-800 / 00 / deepseek-400 | bluish-750 / 00 / deepseek-400 | toasts (`:299-301`, `:451-453`) |
| `--dsw-radius-xs/sm/md/lg/xl/panel` | 4 / 8 / 12 / 16 / 20 / 28 px | — | radii (`base.css:18-23`) |
| `--dsw-shadow-lv*`, `--dsw-elevation-*` | — | — | shadow/elevation scale (`ui-theme/README.md:90`) |

What `dsh-wb-hubs` really uses (a good sanity baseline):
`--dsw-alias-settings-card-stroke`, `--dsw-alias-settings-card-fill`, `--dsw-alias-label-primary`,
`--dsw-alias-label-tertiary`, `--dsw-alias-border-l2`, `--dsw-alias-border-l3`,
`--dsw-alias-bg-layer-1/2/3`, `--dsw-alias-interactive-bg-hover`, `--dsw-alias-state-warn-label`,
`--dsw-radius-md/lg` (`⟨profile⟩/…/client/index.js:81`, `:2725-2760`, `:2830`).

Token-correctness note: components get elevated surfaces from `--dsw-elevation-stroke` +
`--dsw-elevation-panel/prominent/soft`, which layer soft shadows over a hairline; an elevated surface sets
`border: 0` rather than drawing its own outline (`⟨install⟩/@deepseek-ai/dsh-client-ui-theme/README.md:90`).

> Live `Theme.listTokens` was unavailable (inspect timed out). The table above is read from the shipped CSS,
> which the theme README calls the sole color authority — a superset of the live token list, not a substitute
> for checking a theme registration.

---

## 7. Question 6 — config and credentials persistence

### 7.1 `Config` with schemastery

`dsh-wb-hubs`'s real schema (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:2803-2811`):

```js
const Config = z.object({
  enabledModels: z.array(z.string())
    .description("Model ids offered in the model pickers (empty means every model)").volatile(),
  showCreditDock: z.boolean().default(true)
    .description("Show the remaining-credits line under the chat input box").volatile(),
  keepAliveDaemon: z.boolean().default(false)
    .description("Keep a detached background process that refreshes the OAuth credential while DSH is closed").volatile(),
})
```

and how `apply` consumes it (`:2793-2816`):

```js
function unwrapVolatileValue(value) {
  if (typeof value === "object" && value !== null && typeof value.get === "function") return value.get()
  return value
}
function unwrapConfig(value) { /* map each field through unwrapVolatileValue */ }

function apply(ctx, rawConfig) {
  const config = unwrapConfig(rawConfig)
  …
}
```

Facts:

- `export const Config = z.object({...})` from `@deepseek-ai/schemastery` (default export `z`).
- A field is written by settings forms **only if it is `.volatile()`**; ordinary fields keep the Loader's
  normal lifecycle (restart on change) (`⟨install⟩/@deepseek-ai/dsh-settings/README.md:33`;
  `⟨skill⟩/references/configuration.md:12`).
- A volatile field is read with `config.field.get()` at use time — that is the hot-update mechanism
  (`configuration.md:12`; `dsh-llm-pi-ai/src/index.ts:190` `config.providers.get()`).
- Defaults via `.default(value)`; descriptions via `.description(…)` feed the schema-derived form.
- If the plugin ships its own page, tell Settings not to auto-generate one:
  `ctx.inject(['settings'], child => child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)))`
  (`dsh-settings/README.md:39`, and the real `llm-pi-ai` does it at `src/index.ts:176`).
- Locations where the raw config lives: `ctx.fiber.entry.options.config`.

### 7.2 `ctx.configEditor` — persisting your own config

`⟨install⟩/@deepseek-ai/dsh-config-editor/src/index.ts:82-90`:

```ts
async edit(
  entry: Entry,
  change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>,
): Promise<void>
```

Pattern (`⟨skill⟩/references/configuration.md:5-10`):

```js
const entry = ctx.fiber.entry
const editor = ctx.get('configEditor')
if (entry === undefined || editor === undefined) throw new Error('Configuration cannot be saved in this profile')
await editor.edit(entry, current => ({ ...current, field: value }))
```

It validates the complete candidate, preserves YAML comments/`!!js` outside replaced values, serializes with
other profile changes, and refuses values a higher layer overrides (`dsh-config-editor/README.md:12`, `:41-44`,
`:67-69`). Only uniquely addressed entries owned by the profile's root Include are editable (`README.md:69`).
Report a rejection to the user; never hand-edit the profile patch (`configuration.md:3-4`).

### 7.3 `ctx.credentials` — secrets that must not live in config

`⟨install⟩/@deepseek-ai/dsh-credentials/README.md:48-81`:

```js
import { credentialRef, credentialKey } from '@deepseek-ai/dsh-credentials'

// key space (env-var-shaped references)
const ref = credentialRef('MYPROV_API_KEY')
const hit  = await ctx.credentials.resolve(ref)     // { value, source } | undefined
const info = await ctx.credentials.describe(ref)    // { configured, source?, writable, masked? } — never the value
await ctx.credentials.set(ref, 'sk-…')              // stored value outranks environment fallbacks
await ctx.credentials.unset(ref)

// record space <owner>/<id> for plugin-held grants
const key = credentialKey('llm-myprov', 'default')   // <owner>/<id>
await ctx.credentials.readRecord(key)               // CredentialRecord | undefined
await ctx.credentials.describeRecord(key)           // { configured, kind?, writable }
await ctx.credentials.listRecords()                  // [{ key, kind }]
await ctx.credentials.modifyRecord(key, async record => ({ kind: 'grant', payload: { token: '…' } }))
await ctx.credentials.deleteRecord(key)              // no-op when absent
```

- `modifyRecord` is the only record write path; return `undefined` to leave the entry untouched
  (`README.md:65-81`).
- Declare `credentials` in `inject`, or read it with `ctx.get('credentials')`
  (`configuration.md:12`; `llm-pi-ai/src/index.ts:220` soft-reads it).
- `credentials/reference-updated (ref)` and `credentials/record-updated (key)` exist for config UIs
  (`README.md:119-124`).
- A route-level credential reference is exactly how the pi-ai adapter takes keys: `apiKeyEnv` → resolved per
  request through the seam (`⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/index.ts:209-232`).

### 7.4 Volatile namespace writes from the Host (`ctx.settings`)

`dsh-wb-hubs` persists picker/flag state through the settings namespace instead of the config editor
(`⟨profile⟩/lib/index.mjs:2882-2887`):

```js
const settings = ctx.get("settings")
if (settings === undefined) return false
await settings.update(settingsCompatNamespace(ctx), { enabledModels: [...ids] })
```

`SettingsForms.update(ns, values)` is a real method (`⟨install⟩/@deepseek-ai/dsh-settings/src/index.ts:251`) and
form writes refuse stale revisions (`:44-64`). Use `configEditor.edit` for ordinary (non-volatile) fields; use
`settings.update` only for fields you declared `.volatile()`.

---

## 8. Question 7 — install mechanics and the `bin` CLI

### 8.1 What `install_bundle` expects of a local directory

- `target` = the **absolute package directory** (the directory containing `package.json`)
  (`⟨skill⟩/references/plugin-development.md:5`).
- The package must declare `dsh.bundle.patch` (one path, or an ordered list applied in sequence, relative to
  the package root) (`⟨install⟩/@deepseek-ai/dsh-package-manifest/src/types.ts:70-78`).
- A local directory installs as a **link** (`link:<absolute package directory>`,
  `⟨install⟩/@deepseek-ai/dsh-plugin-manager/README.md:52`), so:
  - `files` does not filter what is on disk (`⟨skill⟩/references/host-plugin.md:36`),
  - pnpm does **not** install the linked package's dependencies into it; anything outside the DSH installation
    must already be present in that directory or declared as a peer,
  - rebuilding/restarting is still required after code changes (`README.md:52`).
- `installBundle` runs pnpm in the profile, selects the bundle (enabled by default), and validates the bundle;
  a run that leaves the package missing or another version is undone (`README.md:54`, `:68`).
- pnpm build-script approval is separate: a blocked run reports `pendingBuilds` and needs the user's explicit
  approval, which you may only pass as `approvedBuilds` after they agree
  (`⟨skill⟩/references/host-plugin.md:73`; `dsh-plugin-manager/README.md:72`).
- `platforms` in `dsh.bundle` and bundle `platform` declarations are enforced before enabling
  (`package-manifest/src/types.ts:71-73`; `plugin-manager/README.md:42-44`).
- `dsh.bundle.listedByDefault: false` hides a bundle from GUI lists until enabled/installed
  (`package-manifest/README.md:48`).

### 8.2 Resolve-from-installation vs resolve-from-profile

| What | Declare as | Resolves |
|---|---|---|
| DSH packages (`@deepseek-ai/dsh-llm`, `dsh-host-webserver`, `dsh-settings`, `schemastery`, `cordis`, …) | `peerDependencies` (as `dsh-wb-hubs` does) or nothing | DSH installation — the profile's `node_modules` has no `@deepseek-ai` at all, yet `dsh-wb-hubs` value-imports them (`⟨profile⟩/node_modules` listing; `lib/index.mjs:6-11`) |
| Bundles shipped with dsh (`@deepseek-ai/dsh-base`, `dsh-web-app`, …) | nothing — they "resolve from the dsh installation, so the bundle declares no dependencies on them" | installation first, then profile (`⟨install⟩/@deepseek-ai/dsh/README.md:46`; `⟨skill⟩/references/plugin-development.md:13`) |
| Your own real npm deps | `dependencies` | installed by pnpm into the profile's `node_modules` next to your package |
| `react` / `react/jsx-runtime` | `peerDependencies` for typing only; supplied by the browser module table | browser |

The profile's own manifest is written by `install_bundle`, never by you: do not edit
`⟨profile⟩/package.json` or `⟨profile⟩/cordis.patch.yml` by hand
(`⟨skill⟩/references/plugin-development.md:5`).

### 8.3 `bin` — a CLI subcommand behind the profile

- A `bin` entry is linked into the **profile's** `node_modules/.bin` on install. Verified: the profile's
  `.bin` contains `dsh-wb-hubs`, `dsh-wb-hubs.CMD`, `dsh-wb-hubs.ps1`, `js-yaml*` (directory listing of
  `⟨profile⟩\node_modules\.bin`), matching `"bin": { "dsh-wb-hubs": "lib/bin.mjs" }`
  (`⟨profile⟩/node_modules/dsh-wb-hubs/package.json:22-24`).
- `dsh plugin` **forwards its remaining arguments to pnpm** in the profile directory:
  `dsh plugin --profile <name> <pnpm args>` (`⟨install⟩/@deepseek-ai/dsh/README.md:18`). `pnpm exec <bin>`
  is therefore the invocation, and the bundle documents exactly that
  (`⟨profile⟩/node_modules/dsh-wb-hubs/lib/bin.mjs:10-19`):

  ```text
  dsh plugin --profile web exec dsh-wb-hubs status
  dsh plugin --profile web exec dsh-wb-hubs models --json
  dsh plugin --profile web exec dsh-wb-hubs doctor
  ```

  (Replace `web` with `desktop` for this installation — but see the next bullet.)
- Caveat: the **npm CLI rejects plugin-management requests for the reserved `desktop` profile**; the Desktop
  installation ships the command that can manage it (`⟨install⟩/@deepseek-ai/dsh/README.md:20`). Use the
  Desktop-bundled `dsh` (`D:\Develop\DeepSeek\resources\app.asar\dsh\node_modules\@deepseek-ai\dsh` is that
  installation anchor), not a globally installed npm `dsh`.
- Binaries run with the profile's `node_modules` as cwd resolution root, so a CLI half must import its shared
  code from its own `lib/` (as `dsh-wb-hubs` does: `bin.mjs:2-4` reuses the same chunks as `index.mjs`).

---

## 9. End-to-end skeleton (copy-paste starting point)

### 9.1 `package.json`

```json
{
  "name": "dsh-myprov",
  "version": "1.0.0",
  "description": "Adds the MyProv provider, a settings card, and its API routes to DeepSeek Harness.",
  "type": "module",
  "main": "index.js",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./cordis.patch.yml": "./cordis.patch.yml",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg",
    "./package.json": "./package.json"
  },
  "files": ["index.js", "client.js", "cordis.patch.yml", "locale/*.json", "docs", "icon.svg"],
  "peerDependencies": {
    "@deepseek-ai/dsh-llm": ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-host-webserver": ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/dsh-settings": ">=0.1.2-rc.1 <0.3.0-0",
    "@deepseek-ai/schemastery": "^3.18.2",
    "react": "^18.2.0"
  },
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": {
      "platform": "web",
      "immediately": true,
      "inject": ["@deepseek-ai/dsh-client-ui-renderer", "@deepseek-ai/dsh-client-ui-settings"],
      "external": []
    }
  }
}
```

### 9.2 `client.js`

```js
window.__ModuleLoader__.load({
  id: 'dsh-myprov',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'settings.myprov'

    function MyProvCard({ t, provider, configured, keyConfigured }) {
      return h('div', {
        style: {
          border: '0.5px solid var(--dsw-alias-settings-card-stroke)',
          borderRadius: 'var(--dsw-radius-lg)',
          background: 'var(--dsw-alias-settings-card-fill)',
          color: 'var(--dsw-alias-label-primary)',
          padding: '14px 16px',
        },
      },
        h('div', { style: { fontWeight: 600 } }, t('cardTitle')),
        h('div', { style: { color: 'var(--dsw-alias-label-tertiary)', fontSize: 13 } },
          provider.settingsNs, configured ? t('configured') : t('notConfigured'),
          keyConfigured ? t('keySet') : t('keyMissing')))
    }

    function MyProvSettingsPage({ t, close }) {
      return h('div', null,
        h('h2', null, t('sectionTitle')),
        h('button', { onClick: close }, t('close')))
    }

    return {
      name: 'dsh-myprov-client',
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, {
          zh: { sectionTitle: 'MyProv', close: '关闭', cardTitle: 'MyProv 连接', configured: '已配置', notConfigured: '未配置', keySet: '密钥已保存', keyMissing: '缺少密钥' },
          en: { sectionTitle: 'MyProv', close: 'Close', cardTitle: 'MyProv connection', configured: 'Configured', notConfigured: 'Not configured', keySet: 'Key saved', keyMissing: 'Key missing' },
        }), 'myprov: settings copy')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
          name: 'settings.models.provider-card', key: 'llm-myprov', locale: NS,
        }, MyProvCard))

        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section', id: 'myprov', order: 60,
          label: () => t('sectionTitle'), locale: NS, inject: () => ({ t }),
        }, MyProvSettingsPage))
      },
    }
  },
})
```

### 9.3 `index.js` (Host half) and routes

Use §2.3's `MyProvAdapter` + `apply`, plus §3.4's `registerRoutes`, wired as:

```js
export function apply(ctx, config) {
  const adapter = new MyProvAdapter()
  adapter.baseURL = () => config.baseURL.get()
  adapter.visibleIds = () => config.enabledModels.get()

  ctx.effect(() => { const d = ctx.llm.registerAdapter(['myprov'], adapter); return () => d() }, 'llm-myprov: adapter')
  ctx.effect(() => ctx.llm.registerConfigurableProviders([{
    provider: 'myprov', displayName: 'MyProv',
    settingsNs: ctx.fiber.entry?.options.id ?? 'llm-myprov',
    settingsPath: [], declared: true, defaultBaseURL: 'https://api.example.com/v1',
  }]), 'llm-myprov: directory')
  registerRoutes(ctx, { adapter })
}
```

### 9.4 Verify after install

1. `plugin_manager` `install_bundle` with the absolute directory → read `application` and `warnings`
   (`⟨skill⟩/references/plugin-development.md:20`).
2. `cordis_inspect_query` Host `Config.listConfigs` filtered by `name: dsh-myprov` for the mounted schema;
   Client `Slots.listSubTree` rooted at `settings.section` / `settings.models.provider-card` (needs a connected
   page), and `Theme.listTokens` for the live token list.
3. Confirm the model appears in the composer picker and that `/api/myprov/status` answers 200 JSON from the page
   (`⟨skill⟩/references/verification.md`).

---

## 10. Claim ledger (verified-by-reading index)

| # | Claim | Verified by reading |
|---|---|---|
| 1 | DSH version 0.2.2-rc.3 | `⟨install⟩/@deepseek-ai/dsh/package.json:5` |
| 2 | Profile plugin imports `@deepseek-ai/dsh-llm`, `-llm-pi-ai`, `schemastery` at runtime | `⟨profile⟩/node_modules/dsh-wb-hubs/lib/index.mjs:6-11` |
| 3 | Profile `node_modules` has no `@deepseek-ai` | directory listing of `⟨profile⟩\node_modules` |
| 4 | `LlmAdapter` method set / abstract `stream` | `⟨install⟩/@deepseek-ai/dsh-llm/src/index.ts:223-318` |
| 5 | `registerAdapter` signature + `DUPLICATE_ADAPTER` + `replace` | same `:408-445`, `:324-342` |
| 6 | `registerConfigurableProviders` + directory entry fields | same `:502-563`; `src/types.ts:246-285` |
| 7 | GUI needs `listModels`; catalog advisory | `⟨install⟩/@deepseek-ai/dsh-llm/README.md:28`; `src/types.ts:368-385` |
| 8 | `llm/models-updated` / `llm/adapters-updated` events | `⟨install⟩/@deepseek-ai/dsh-llm/src/types.ts:13-31` |
| 9 | pi-ai exports (`PiAiAdapter`, `ResolvedPiAiProviderProfile`, `Config`) | `⟨install⟩/@deepseek-ai/dsh-llm-pi-ai/src/index.ts:78-94` |
| 10 | `PiAiAdapterOptions` + required `auth` | `…/dsh-llm-pi-ai/src/adapter.ts:87-147` |
| 11 | pi-ai snapshot identity / live catalog rebuild | `…/adapter.ts:296-311`, `:346-401` |
| 12 | pi-ai route swap via `registration.replace` + `loader/volatile-update` | `…/dsh-llm-pi-ai/src/index.ts:313-346` |
| 13 | pi-ai profile schema + `resolveProfiles` resolved shape | `…/src/config.ts:355-380`, `:441-551` |
| 14 | codearts adapter construction / profile / subclass | `⟨profile⟩/…/lib/index.mjs:725-795` |
| 15 | codearts registration + cleanup | `⟨profile⟩/…/lib/index.mjs:3300-3331` |
| 16 | codearts Config / name / inject / apply | `⟨profile⟩/…/lib/index.mjs:2788-2816` |
| 17 | `WebRoute`, `WebResource`, `register`/`registerUpgrade`, matching order | `⟨install⟩/@deepseek-ai/dsh-host-webserver/src/index.ts:48-82`; `README.md:59-67` |
| 18 | No server-wide auth on routes | `⟨install⟩/@deepseek-ai/dsh-host-webserver/README.md:132` |
| 19 | `/api` bridge + cookie auth owned by Connection | `⟨install⟩/@deepseek-ai/dsh-client-connection/README.md:34`, `:41-49` |
| 20 | codearts route paths, `kind: 'exact'`, disposers | `⟨profile⟩/…/lib/index.mjs:1563-1607`, `:2532-2635` |
| 21 | codearts Host+Origin loopback check; `json()` helper | `⟨profile⟩/…/lib/index.mjs:1699-1709`, `:1928-1944` |
| 22 | No `authenticatedUrl` symbol in the bundle | grep of `lib/index.mjs` for `authenticatedUrl` → no match |
| 23 | Client factory wrapper + `module.exports` return | `⟨profile⟩/…/lib/client/index.js:1-10`, `:3459-3465` |
| 24 | Client `name`/`inject` values | `⟨profile⟩/…/lib/client/index.js:3323-3324` |
| 25 | Template client.js lazy factory | `⟨skill⟩/templates/decoration/client.js:1-22` |
| 26 | `DshClientManifest` fields (`platform`, `inject`, `immediately`, `external`) | `⟨install⟩/@deepseek-ai/dsh-package-manifest/src/types.ts:86-100` |
| 27 | `./client` export is the bundle path | `⟨profile⟩/…/package.json:41-44`; `⟨install⟩/…/dsh-client-modules/README.md:34` |
| 28 | React from the module table; no duplicate React | `⟨skill⟩/references/ui-plugin.md:9`; `dsh-client-modules/README.md:55` |
| 29 | `settings.section` kind/scope/owner props; icon slot | `⟨install⟩/@deepseek-ai/dsh-client-ui-settings/src/client/contract/slots.ts:57`, `:134-145` |
| 30 | Section options `id`/`order`/`label` | same `:47-56`; `ui-settings-general/README.md:80` |
| 31 | codearts registers `plugins.bundle.config` keyed by package | `⟨profile⟩/…/lib/client/index.js:3343-3354` |
| 32 | `plugins.bundle.config`/`plugins.item`/`plugins.row.config` contract | `⟨install⟩/@deepseek-ai/dsh-client-ui-plugin-manager/README.md:89-99`, `:153` |
| 33 | `settings.models.provider-card` keyed by settingsNs + props | `⟨install⟩/@deepseek-ai/dsh-client-ui-settings-models/src/client/slot-contract.ts:33`, `:44-52` |
| 34 | Locale register/bind/resolveText + required `zh`+`en` | `⟨install⟩/@deepseek-ai/dsh-client-locale/README.md:40-46`, `:139` |
| 35 | Theme aliases light/dark + settings-card aliases + radii | `⟨install⟩/@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css:176-326`, `:328-475`; `base.css:18-33` |
| 36 | `configEditor.edit(entry, change)` signature | `⟨install⟩/@deepseek-ai/dsh-config-editor/src/index.ts:82-90` |
| 37 | credentials ref/record API | `⟨install⟩/@deepseek-ai/dsh-credentials/README.md:48-81` |
| 38 | volatile fields + `settings.configure({auto:false})` | `⟨install⟩/@deepseek-ai/dsh-settings/README.md:33`, `:39` |
| 39 | `settings.update(ns, values)` used by codearts | `⟨profile⟩/…/lib/index.mjs:2882-2887`; `⟨install⟩/…/dsh-settings/src/index.ts:251` |
| 40 | Bundle install semantics (`link:`, pnpm, restore, pendingBuilds) | `⟨install⟩/@deepseek-ai/dsh-plugin-manager/README.md:52-72` |
| 41 | `dsh plugin … <pnpm args>` forwarding | `⟨install⟩/@deepseek-ai/dsh/README.md:18` |
| 42 | `dsh plugin --profile … exec dsh-wb-hubs …` documented usage | `⟨profile⟩/…/lib/bin.mjs:10-19` |
| 43 | Profile `.bin` entries for the bundle's bin | listing of `⟨profile⟩\node_modules\.bin` |
| 44 | Desktop profile managed only by the Desktop-installed command | `⟨install⟩/@deepseek-ai/dsh/README.md:20` |
| 45 | Bundle/dsh resolution order | `⟨install⟩/@deepseek-ai/dsh/README.md:46`; `⟨skill⟩/references/plugin-development.md:13` |

## 11. Unverified / flagged

1. **Live slot tree and live theme tokens were not inspected** — both `cordis_inspect_query` Client calls timed
   out on three consecutive attempts each: `Slots.listSubTree` (`root: "settings.section"`) and
   `Theme.listTokens`. Claims about slots/tokens therefore rest on the declaring packages' source/READMEs plus
   real bundles. `Slots.listSubTree`
   for `settings.section`, `settings.models.provider-card`, and `plugins.bundle.config` is the first thing to
   re-run with a connected page.
2. **`ctx.slots.register(options, Component)`'s formal option interface was not read** — the package
   `@deepseek-ai/dsh-client-ui-slots` is not installed in this asar (only a dev dependency of `dsh-wb-hubs`).
   Option keys (`name`, `id`, `key`, `order`, `label`, `locale`, `inject`) and prop merging are inferred from
   the declarers' contract comments and three independent real registrations (codearts, the plugin-manager
   sample, the template). No live type declaration was available.
3. **`llm/models-updated` publish/consume behavior was not observed at runtime** — the event is declared
   (`dsh-llm/src/types.ts:24-31`) but no shipped bundle emits it, so what the selector does on receipt is
   unverified. Verified behavior: `listModels()` is advisory-but-required-for-GUI, and the pi-ai adapter
   rebuilds its snapshot on profiles identity change.
4. **Install mechanics were not exercised** — `plugin_manager` is not among this session's tools, so §8 is
   read from the plugin-manager/dsh READMEs plus the observed profile state (`.bin`, dependency list,
   `cordis.patch.yml`). Local-directory `link:` behavior, `pendingBuilds`, and application statuses are
   documented but not reproduced here.
5. **Path B dependency resolution** — `@earendil-works/pi-ai@1.3.0` exists in the installation's
   `node_modules` (`package.json:2-3`), but whether a *profile* plugin can bare-import it (as opposed to the
   `@deepseek-ai/*` packages that demonstrably resolve) was not tested. `dsh-wb-hubs` avoids the question by
   vendoring pi-ai into `lib/` (`lib/index.mjs:809-811`). Treat Path A as the safe default.
6. **Desktop vs Web profile** — the ground-truth bundle here is installed in the reserved `desktop` profile;
   some `dsh plugin` verbs are refused for that profile by the npm CLI (`dsh/README.md:20`). The Desktop-hosted
   equivalent path was read but not executed.
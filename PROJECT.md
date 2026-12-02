# nexus-dom project notes

Status: `1.0.0` is published. `1.0.1` adds the documentation site and is ready for release checks.

## Scope

`nexus-dom` builds browser interfaces from JSX, with app-scoped stores,
fine-grained DOM updates, tracked components, server rendering and hydration.
It uses `nexus-state` internally to manage state and preserve update provenance.

## Rendering model

A component can mix two subscription paths. Reading `state` during render
tracks dependencies for a local rerender. A later read, including inside an
event handler, gets the current value without changing those dependencies.
A `$` binding connects a store field or
selector directly to a DOM update through the scheduler. Commit callbacks
receive the update context from the originating store change.

The application API uses `store(...)` descriptors and
`component(render, dependencies)` JSX components. `createApp()` owns renderer
roots and resolves each descriptor to one Nexus instance per app.
The render callback receives the store scope and JSX props separately.

The renderer binds Nexus sources internally. Applications use the main entry
for stores and browser rendering, and the server entry for HTML.

`component` takes explicit dependencies, and `componentScope` shares a map
of store namespaces across components. Stable local trees of plain elements,
text and unchanged live bindings are reconciled positionally in place.
Text, properties, events and refs update while preserving element identity
and focus. Structural changes and
component, keyed or dynamic boundaries still use atomic owned replacement.
Fine-grained `$` bindings and keyed `.each(...)` update their own regions.

## Current boundaries

- Browser DOM rendering, synchronous HTML serialization and hydration for the
  current VNode model, including strict JSON state transfer for lazy stores.
- `nexus-state` is a regular dependency, not copied into the renderer runtime.
- The renderer owns DOM and lifecycle; `nexus-state` owns data and actions.
- No general Virtual DOM or whole-tree reconciliation; tracked views only have
  a bounded positional fast path for stable plain-DOM shapes.
- `.if()`, `.branch()` and `.each()` use the same ownership and cleanup model.
- Keyed arrays use `liveArray.each(project)`. Unchanged rows preserve DOM
  identity and ownership. Changed values update live item bindings in place.
  During a tracked rerender, a keyed region at the same position can keep
  compatible rows for the same live source and refresh their projections.
  Row IDs are lazy. Read `{ id }` in the callback's second argument when
  a row needs a DOM ID.
- General reorders use LIS to minimize physical moves. A store action's
  `list(key)` attaches operation metadata to the Nexus `UpdateContext`, so
  direct array bindings can skip the O(n) key scan for known operations.
  The renderer checks the array revisions first. When an action coalesces
  writes and the last operation covers only part of the change, it reconciles
  the final array.
- Keyed blocks prefer `ParentNode.moveBefore()` so modern browsers retain focus
  and DOM state during moves; `insertBefore()` remains the compatibility path.
- `list(key).batch(...)` preserves an ordered set of operations and unique
  operation ids through one automatically batched Nexus notification. Arbitrary
  array replacement still uses O(n) reconciliation because identity alone does
  not describe a diff.
  The batch callback can read pending operations through its array getter.
- Keyed blocks and dynamic branches retain their actual top-level nodes. No
  wrapper elements or markers are required for these regions in server HTML.
- DOM block references remain private renderer ownership. They are not stored in
  Nexus state, because one store may feed several roots and DOM resources must
  follow root disposal. Store `refs` hold mutable runtime values.
- `nexus-state` is a regular dependency and the default data model. The main
  entry re-exports `persist` for store lifecycle hooks.
- `styled-atom` integration should use lifecycle ownership rather than merging its runtime into this package.
- `app.dispose()` owns all roots and setup cleanups; `setup({ onCleanup })`
  provides lifecycle for sockets and other user runtime refs.
  Disposal finishes before reporting a cleanup error.
- SVG elements use their native namespace, and `animationFrame` scheduling is
  available for paint-aligned canvas/scroll-style workloads.
- Initial mount failures dispose partial owners before rethrowing. Dynamic
  branches are prepared off-DOM and retain the previous branch on failure;
  scheduled errors can be observed through renderer `onError` without blocking
  unrelated bindings in the same commit.
- Library-owned failures use exported `NexusDOMError` with the visual format
  `nexus-dom: [CODE]` followed by an actionable message. Errors thrown by user
  code remain untouched.

## Structural hash decision

A hash of serialized list or DOM structure is not used as an update protocol.
An order-sensitive hash can show that an arbitrary tree changed, but it cannot
describe which rows moved or which DOM operations restore the new order. A
per-row hash still requires an O(n) pass, duplicates keyed identity and needs a
collision check. Maintaining hashes incrementally would itself require precise
mutation metadata, which `list(...)` already provides without losing the
operation. Hashes may still be useful later for hydration or immutable-subtree
memoization, but they do not reduce the physical work of a full reverse.

## Component IDs and hydration

Component scopes expose a lazy `id` string. Base IDs use the fixed
`nxs-<7-character hash>` form derived from the contract version, root prefix
and owner path. Typed keyed-row segments make identity
independent of list position. Browser and server rendering now mirror tracked,
dynamic, keyed and boundary ownership and produce matching IDs for the same
root prefix and initial tree. Hydration reads that prefix from the server HTML.
Use distinct server prefixes for multiple roots on one page.
A per-root claim map rejects the unlikely
case of a 42-bit collision. Hydration uses the same traversal to recover
structural boundaries. Paired server markers preserve reactive text nodes.

## Current assessment

### Strengths

- Fine-grained bindings update concrete DOM nodes without rerunning a component
  or diffing its complete subtree.
- Nexus update contexts reach the DOM commit boundary, so state provenance can
  support diagnostics and future developer tools.
- Keyed rows retain DOM identity, ownership and focus; exact list operations
  avoid rediscovering a diff that the application already knows.
- Components, runtime ternaries and keyed lists work without a compiler beyond
  the normal JSX runtime transform.
- The renderer has explicit ownership, deterministic cleanup, atomic dynamic
  branch replacement and actionable library errors.
- Local error boundaries dispose failed owned subtrees, render recovery UI and
  can remount their original children from current state.
- Update and reorder performance is already close to Solid in the current
  browser benchmark, while the API remains centered on `nexus-state`.

### Developer value

The current model is most promising for applications with long-lived DOM and
frequent sparse updates: editors, dashboards, interactive tables, task boards,
streaming status screens, scroll-driven interfaces and canvas-adjacent tools.
It is especially useful when focus, selection, element identity or explicit
update provenance matters more than recreating component trees. `createApp`
owns the render and store lifecycle for components that declare scoped state,
actions and refs.
`componentScope(...)` makes shared stores available at the rendering boundary, so plain
tracked state, actions, fine-grained bindings and runtime refs do not need prop
drilling or a provider hierarchy.

### Limitations

- Boolean conditional UI uses `live.if(truthy, fallback)`;
  value-dependent branches use `.branch(...)`. Bare reactive JSX
  expressions cannot work with one-shot components without a compiler or
  component reruns.
- Tracked views preserve identity for stable plain-DOM shapes, but structural
  changes and component, keyed or dynamic boundaries still replace their owned
  branch. Larger focus-sensitive trees must keep stable boundaries or move hot
  values into `$` bindings.
- Arbitrary array replacement needs O(n) keyed reconciliation. Fast exact
  operations require `list(...)` metadata.
- Hydration reuses stable elements/text and attaches live bindings, events,
  refs, tracked views, dynamic branches, keyed blocks and error boundaries.
  Root mismatch replacement and lazy-store state transfer exist; branch-local
  fallback does not. Server rendering intentionally skips store setup;
  hydration restores JSON-safe state before running it once on the client.
- Hydration state currently matches stores by deterministic resolution order
  plus exact top-level keys. It rejects lossy JSON values and assumes the same
  server/client view build; explicit store serialization IDs and custom codecs
  remain possible later extensions.
- Branch-local mismatch recovery is intentionally deferred. Root remount has a
  small, deterministic cleanup contract; local recovery needs evidence from
  large SSR views before adding boundary state or server markers.
- Lazy-store `setup` prepares the first client render. The one-time `mount`
  callback connects persistence and devtools after DOM adoption or insertion.
  The app owns both lifecycles and disposes their resources.
- Empty text anchors are still internal structural nodes, even though comments,
  wrappers and custom attributes were removed.
- `moveBefore()` preserves state in Chromium and Firefox. WebKit currently uses
  `insertBefore()`; the renderer keeps the active block stationary during
  general and exact moves, preserving focus in the tested cases, but cannot
  promise every other stateful-move behavior of the native primitive.
- The complete tree-shaken renderer and `nexus-state` runtime currently measure
  about `16.19 KiB gzip`; actual application cost still depends on imported APIs
  and bundler behavior.
- Writable `$field.set(value | project)` covers small local
  changes without forcing one-off actions; actions remain the domain-command
  path. Runtime refs stay separate because state participates in cloning,
  reset, persistence, devtools and server serialization.

### Maintenance priorities

1. **Cold mount and tail latency.** A fresh-page, first-call measurement now
   runs each renderer in a new page with balanced order. The current Chrome
   median is about `13.2 ms` for nexus-dom, `15.4 ms` for React, `14.4 ms` for
   Solid and `16.0 ms` for Preact Signals. This excludes network loading and is
   not a full cold-navigation metric; p95 and other browsers still matter.
2. **Per-row allocation.** Every keyed row owns an Owner, mutable LiveItem,
   Proxy, field storage and subscriptions. A focused sampling heap benchmark now
   separates keyed-static infrastructure from one and two DOM bindings. Single
   cleanup/field storage, a shared Proxy handler and scheduler token, a
   prototype row controller, and scalar storage for single-node rows reduced
   one-field rows from roughly `979` to `686 B/row` and two-field rows from
   `1,287` to `996 B/row`. The current ref-mount lifecycle measures keyed-static
   infrastructure at `313 B/row`, Preact Signals at `755 B/row` and Solid at
   `566 B/row`. The remaining gap to Solid is primarily binding/subscription
   state rather than retained leaks; disposal still returns to baseline.
3. **Update granularity.** The density benchmark compares field bindings and
   tracked rerenders over 500 components. The crossover for dense updates
   fell between eight and sixteen fields. The sixteen-field run measured
   `4.8 ms` and about `12.2 KB` of retained JS per component for bindings,
   versus `3.9 ms` and about `2.3 KB` for tracked rerenders. Use this workload
   to check the cost of changes to either subscription path.
4. **Generic list fallback.** Keep O(n) reconciliation for arbitrary `set` and
   improve exact operations instead of hiding scans behind structural hashes.
5. **Error recovery.** The local owned boundary now has explicit fallback,
   reset and outward propagation semantics. Event-handler and arbitrary async
   errors intentionally remain outside its rendering scope; global `onError`
   remains the final renderer-level reporting hook.
6. **Compatibility and evidence.** Chromium, Firefox and WebKit now share the
   same correctness gates and broad relative result. A 4x CPU-throttled Chrome
   run and total bundled dependency cost are recorded; real mobile hardware and
   full network-cold navigation remain necessary before public claims.

## First stable release

`1.0.0` is prepared with an MIT license and awaits publication to npm.
`component` and `componentScope` are the tracked component
API. Scoped `state` reads subscribe by namespace. The component's
`select()` tracks fields for derived bindings. Action modules use
`createActs()` and share the same context as inline actions.

The package smoke installs the tarball in an empty directory, then compiles
and runs ESM and CommonJS consumers. Declarations sit beside the matching
runtime files in `dist/esm` and `dist/cjs`, so TypeScript resolves each module
format independently.

The issue-triage browser smoke covers separate issue, filter and preference
stores. Keep issue data and selection in one store because a single action
can change both. Run the smoke with `npm run smoke:dogfood`.

## DOM and hydration trust boundaries

Use application-owned JSX templates and pass untrusted text as children
of ordinary elements. The browser writes text nodes and the server escapes
text and attribute values.

The renderer rejects `innerHTML`, `outerHTML`, `srcdoc` and
`dangerouslySetInnerHTML`. Use function handlers such as `onClick` for
events. The browser and server reject inline event attributes such as `onclick`.

The URL check covers `href`, `src`, `action`, `formAction`, `poster`,
SVG `xlink:href` and `data` on `object` elements. These accept relative
URLs and the `http:`, `https:`, `mailto:` and `tel:` schemes. A rejected
live update leaves the previous URL in place and follows the renderer's
error handling path.

Apply your own origin and resource rules before binding untrusted URLs.
Keep arbitrary property maps, CSS, executable element content and markup
from untrusted sources outside your templates. Hydrate HTML generated from
trusted templates and state.

Hydration sends lazy-store snapshots to the browser in the HTML. Treat
that state as public to the recipient and keep credentials and server-only
data outside those stores. Authorize actions on your server and treat state
received from the client as untrusted.

## Development

Run `npm run dev` from a checkout to open the issue-triage playground.
Run `npm run site` for the documentation site. It renders README sections and
public JSDoc without a separate copy of the API text. `site:check` and
`site:build` are part of `npm run check`; `site:preview`, `site:deploy`,
`site:deploy:watch` and `site:open` follow the other library sites.

<details><summary><b>Build and browser checks</b></summary>
<br>

```bash
npm install
npm run dev
npm run check
npm run smoke:package
npm run smoke:package:browser
npm run smoke:dogfood
npm run smoke:dogfood:ssr
```

`npm run build` uses Rollup to produce Terser-minified ESM and CJS graphs for
the main, JSX runtime and server entries. Declarations are emitted
for ESM and CommonJS, and `npm run smoke:dist` loads every built runtime
entry in both module formats.

`npm run package-prepare` runs the checks and stages the built package in
`publish/` with a manifest for npm consumers. The changelog stays in the
repository and is not included in the published package. `npm run release:check`
also installs the staged tarball in clean ESM and CommonJS consumers
and previews its contents. `npm run release:publish` runs those checks
before publishing `publish/` to npm. Pass `-- --dry-run` to preview the
publish step. A direct `npm publish` from the repository root is blocked.

`npm run smoke:dogfood` builds the playground and checks filtering, editing,
keyed moves, focus and persisted preferences in Chromium. Set `CHROME_PATH`
to use a specific browser executable.

`npm run smoke:dogfood:ssr` serves the same workspace through Vite's SSR
loader. It checks that hydration adopts the server DOM, keeps the focused
search input and applies persisted preferences after hydration. Set
`NEXUS_DOM_BROWSER` to `firefox` or `webkit` to run with those browsers.

`npm run smoke:package:browser` installs the built tarball in a clean
directory and builds the lifecycle test page against that copy. It checks
keyed moves with a focused input, recovery from a rendering failure, shared
state across browser history and cleanup on screen exit and app disposal.
To try the same page manually, open `/crash.html` in the dev server.

</details>

<details><summary><b>Benchmarks</b></summary>
<br>

| Command | What it measures |
| --- | --- |
| `npm run benchmark` | jsdom microbenchmarks for writes, bindings and subtree rebuilds |
| `npm run benchmark:browser` | Keyed updates and reorders, forced layout and disposal |
| `npm run benchmark:compare:matrix` | Production builds against React, Solid and Preact Signals in Chromium, Firefox and WebKit |
| `npm run benchmark:compare:mobile` | The Chromium comparison with 4× CPU throttling |
| `npm run benchmark:heap` | Retained allocations per keyed row in Chromium |
| `npm run benchmark:density` | Sparse and dense updates through `$` and `state` |
| `npm run benchmark:selector-selection` | Field-level selector tracking in namespaced stores |
| `npm run benchmark:bundle` | Tree-shaken ESM entry sizes before and after gzip |

The browser comparison checks row order, text, row identity and text node
identity before timing, and reports focus retention for each reorder.
All timed mounts and updates include a synchronous layout read. The heap
comparison reports the median of three passes with a rotated variant order.
See [Benchmark policy](#benchmark-policy) for measurement limits.

</details>

### Vite 8 and TypeScript setup

Set the runtime in `vite.config.ts`.

```ts
import { defineConfig } from "vite";

export default defineConfig({
  oxc: {
    jsx: {
      runtime: "automatic",
      importSource: "nexus-dom",
    },
  },
});
```

Set the JSX types in `tsconfig.json` and let Vite handle the transform.

```json
{
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "preserve",
    "jsxImportSource": "nexus-dom"
  }
}
```

## Benchmark policy

`npm run benchmark:selector-selection` changes only `selectedIssueId` in
a keyed list with an unchanged filter. Both variants update the selected ID
and keep the list mounted. In two local Chromium runs with 150 measured
updates per case, the namespaced selector reran 150 times per run. The
median for an update plus DOM flush was about 0.13 ms at 1,000 rows and
1.37 to 1.65 ms at 10,000 rows. The flat selector tracks fields and ran zero times. Its
selection-only timing fell below the fixture's timing resolution.

After adding field tracking to the scoped selector, it also
ran zero times at both row counts in the same fixture. The whole-namespace
control deliberately enumerates the issues store and still runs on all 150
updates. Ordinary `state` reads in a scoped component still subscribe at
store granularity.

Microbenchmarks are regression tools, not marketing evidence. Meaningful comparisons must use production browser builds and equal behavior. Measure initial mount, one-of-many updates, bulk updates, structural list changes, branch replacement, event storms, cleanup, heap retention and bundle size. Direct DOM is the lower bound; React, Preact Signals and Solid are comparison points once the model supports equivalent structural behavior.

### November 29 API follow-up

Compared the working tree with `1f4054d` on the same machine and with the
same installed dependencies. The four-renderer fixture uses production
builds, 1,000 rows, manual flush and forced layout. Chromium 158 at 1× CPU
reported these medians in milliseconds:

| Renderer | First mount | Warm mount | Replace one row | Last to first | Full reverse |
| --- | ---: | ---: | ---: | ---: | ---: |
| nexus-dom at `1f4054d` | 14.4 | 1.4 | 0.5 | 0.6 | 1.4 |
| nexus-dom working tree | 14.0 | 1.5 | 0.5 | 0.7 | 1.4 |
| React | 14.2 | 1.5 | 0.6 | 2.3 | 2.3 |
| Solid | 14.3 | 1.5 | 0.5 | 0.7 | 1.4 |
| Preact Signals | 15.1 | 1.8 | 0.5 | 0.8 | 3.6 |

Across two runs at 4× CPU, nexus-dom first mount changed from 17.1 to
17.9–18.0 ms and warm mount from 6.2 to 6.3–6.4 ms. Full reverse moved from
5.6–5.7 to 5.6–6.1 ms. Warm mount p95 changed in opposite directions across
the two runs, and current reverse p95 varied from 6.5 to 11.3 ms. Treat
the tail measurements as variable. The working tree
preserved focus in all three engines. In the WebKit fixture, React also
preserved focus. Solid and Preact Signals lost it.

Chromium retained JS bytes per mounted row after forced GC:

| Fixture | 1,000 rows before | 1,000 rows after | 10,000 rows before | 10,000 rows after |
| --- | ---: | ---: | ---: | ---: |
| Keyed static fields | 382 | 469 | 354 | 440 |
| nexus-dom, one live field | 773 | 860 | 726 | 810 |
| nexus-dom, two live fields | 1,074 | 1,134 | 1,033 | 1,069 |

At 10,000 rows the competitor fixtures used 232 B/row for React, 557 for
Solid and 755 for Preact Signals. These measurements exclude native DOM
memory. The reactive nexus-dom fixtures returned close to baseline after
disposal. The tree-shaken full ESM entry grew from 12.72 to 14.25 KiB gzip,
or from 14.24 to 15.81 KiB with nexus-state included.

A separate production fixture used the public `component` API with 1,000
editable rows. The combined component read a tracked value and rendered
`$.items.each(...)`. The split fixture used sibling components under a
parent with no state reads. Across 240 warm samples per case, the combined
component's last-to-first move went from 5.6 to 1.7 ms and an unrelated
tracked update went from 5.5 to 0.7 ms. Both updates now preserve the same
focused input and its draft. The split version moved in 0.9 ms on both
revisions, and unrelated updates were below the timer's 0.1 ms resolution.
The comparison covers direct live array bindings. The subsequent filtered
list fix also reconciles `select()` results recreated within the same store
scope. Standalone and live-only lists can release the row projection after
mounting, since they have no tracked parent render to reconcile against.

### November 29 filtered lists and heap

Rebinding a recreated `select()` result keeps compatible rows at the same
JSX position. The package smoke exercises focus and draft text in Chromium,
Firefox and WebKit. Lists that cannot be patched by a tracked parent drop
the row projection after mounting.

The same Chromium retained-heap fixture after that change, in bytes per row:

| Fixture | 1,000 rows before | 1,000 rows after | 10,000 rows before | 10,000 rows after |
| --- | ---: | ---: | ---: | ---: |
| Keyed static fields | 469 | 357 | 440 | 327 |
| nexus-dom, one live field | 860 | 746 | 810 | 698 |
| nexus-dom, two live fields | 1,134 | 1,068 | 1,069 | 1,005 |

The 10,000-row comparison measured 232 B/row for React, 566 for Solid and
755 for Preact Signals. These figures are retained JS heap for this fixture.
Lists owned by a parent that tracks render state still keep the projection
needed for local reconciliation. Their retained heap was not isolated here.
The Chromium medians for warm mount and full reverse were 1.5 and 1.4 ms.
The full ESM bundle with nexus-state included grew from 15.81 to 16.19 KiB gzip.

### Retained heap of lists in tracked components

`npm run benchmark:compare` mounts the same public `component` and the same
`<section><span>…</span></section>` DOM in two variants. One supplies a constant
caption. The other reads the same caption from `state` during rendering, so
the renderer retains each row's projection for reconciliation. The number
of live row fields is held constant within each pair. Chromium collects GC
before mount, after mount and after disposal. There are three pairs per case
and the mount order alternates.

Median retained JS bytes per row:

| Rows | Live fields | Without state read | With state read | Extra per row (paired median) |
| ---: | ---: | ---: | ---: | ---: |
| 1,000 | 0 | 422 | 555 | 143 |
| 1,000 | 1 | 682 | 818 | 146 |
| 1,000 | 2 | 1,111 | 1,198 | 87 |
| 10,000 | 0 | 367 | 509 | 142 |
| 10,000 | 1 | 615 | 756 | 140 |
| 10,000 | 2 | 1,044 | 1,137 | 93 |

The extra retained heap is about 0.9–1.4 MiB at 10,000 rows. After disposal
the tracked 10,000-row fixtures are within roughly 6 KiB of their pre-mount
heap. The figures exclude native DOM memory. They isolate the cost of
making a list eligible for reconciliation, even when the tracked field is
unrelated to the row data. Keeping the tracked caption and the live list
in sibling components avoids that per-row cost. A renderer optimization
could reduce the retained projection used to patch compatible rows.

### Keyed JSX from ordinary `.map()`

An isolated runtime prototype tested direct arrays of keyed DOM elements from
`state.items.map(item => <li key={item.id}>…</li>)`. It reused local DOM
patching and the keyed renderer's move ordering. A first version handled
reorders of the same rows. A second gave each row its own owner for insertion
and disposal. Both ran against the same store actions and markup as
`$.items.each(...)`: an editable `<li>` with one title and an uncontrolled
input. No compiler or production renderer changes were used.

On both Chromium and WebKit, the second prototype and `.each()` kept the
same input node, focus and draft through a title update, a last-to-first
move, a reverse, an append and a removal of another row. The existing plain
`.map()` kept them only on the title update.

Chromium results from the production fixture:

| Variant | Mount, 1,000 rows | One title update | Last to first | Full reverse | Retained JS heap, 10,000 rows |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current `.map()` | 8.2 ms | 1.3 ms | 8.4 ms | 8.6 ms | 363 B/row |
| Keyed `.map()`, with row owners | 8.4 ms | 1.4 ms | 1.4 ms | 9.5 ms | 495 B/row |
| `.each()` | 8.6 ms | 0.1 ms | 0.1 ms | 8.1 ms | 637 B/row |

The runner alternated variant order with 54 mount and 66 update samples per
case. Memory uses forced GC and the median of three samples. The cheaper
reorder-only prototype used about 368 B/row and rebuilt rows on append or
remove. The row-owner prototype saved about 22% retained JS heap against
`.each()` in this fixture. A repeat measured 494 B/row for the prototype and
637 B/row for `.each()`, with the same rounded title-update and move medians.
Each change still ran the whole `.map()` and compared row JSX. The fixture
covers plain elements. Hydration, arbitrary component rows and mixed keyed
and unkeyed children remain untested.

### Compact live row fields

Rows keep up to four cached fields on the existing field objects and use
a `Map` for wider rows. A direct DOM binding now removes its listener
through the owner's cleanup, saving the separate unsubscribe closure.
Public subscriptions and computed bindings still use their existing API.

Chromium retained JS heap at 10,000 rows, in bytes per mounted row:

| Fixture | Before | Field storage only | Storage and direct cleanup |
| --- | ---: | ---: | ---: |
| Comparison, one live binding plus a read of `item.id.get()` | 698 | 606 | 554 |
| Comparison, two live bindings | 1,005 | 913 | 809 |
| Public component, one field object and one binding | 615 | 615 | 563 |
| Same component with a tracked `state.caption` read | 756 | 756 | 704 |
| Public component, two live fields | 1,044 | 952 | 847 |
| Same component with two live fields and `state.caption` | 1,137 | 1,044 | 940 |

The intermediate run isolates the compact field storage. Its gain on the
comparison's one-binding row comes from the two cached fields, one of which
is only read. Direct cleanup saves about 52 bytes per DOM binding in the
controlled fixture. The no-binding control stayed around 327 B/row.
At 1,000 rows the comparison moved from 746 to about 599 B/row for one
binding and from 1,067 to about 870 B/row for two. The 10,000-row retained
heap after disposal was within about 3 KiB of the starting value in both
optimized runs.

The 1,000-row comparison's warm mount and reverse medians remained 1.5 and
1.4 ms. Updating one row measured 0.5–0.6 ms across optimized runs. A separate
fixture with 1, 2, 4, 8 and 16 live fields per row held the rounded median
for bulk updates across all densities. Warm mount p95 was 2.1–3.0 ms in two
baseline runs and 3.4–3.5 ms in two optimized runs. This is a tail difference
in the local fixture. The full bundle including nexus-state grew from
16.19 to 16.31 KiB gzip.

### Keyed projection, mount tail and issue screen

Rows that can be patched by a tracked component keep their projection on
the existing keyed block. The paired Chromium `benchmark:compare` probe
uses the compact live-field implementation above as its baseline. Median
retained JS heap per row after forced GC, across three passes:

| Live fields | 1,000 tracked rows before → after | 10,000 tracked rows before → after |
| --- | ---: | ---: |
| 0 | 554 → 525 B | 509 → 476 B |
| 1 | 766 → 734 B | 704 → 671 B |
| 2 | 1,001 → 969 B | 940 → 908 B |

Untracked rows stayed within roughly 2 B/row. At 10,000 rows, the tracked
cases came back within 12 KiB of their pre-mount heap after disposal.
Warm mount in the balanced comparison stayed at 1.4 ms median, with
3.3 → 3.2 ms p95 from 48 samples per build.
The full gzip bundle including nexus-state grew by 94 bytes (16.31 →
16.40 KiB). The server entry stayed at 9.39 KiB including nexus-state.

An isolated warm Chromium mount of 1,000 rows split setup (store, bindings
and host), render, and a forced layout read into separate timings. Across
420 samples per build, setup measured 0.30 ms median / 0.40 ms p95, render
0.90 ms / 1.20–1.30 ms, and layout 0.90 ms / 1.10 ms. A separate CDP
trace found main-thread GC overlapping 7 of the 9 slowest mounts before
and 8 of 9 after, against 7 and 10 overlaps across all 180 mounts per
build. GC is a contributor to the tail in this fixture. Some slow mounts
had no GC overlap, and the traced mount distribution is separate from
the balanced comparison.

A production issue-screen fixture exercises `select(...).each(...)` with
four live bindings per row and a draft input. It alternates narrower and
broader queries and replaces the input array with fresh objects and stable
IDs. The Chromium A/B run used 90 timed updates per case and checked row
count, last-row position, refreshed text, focus, and draft input identity.
Median / p95 in milliseconds:

| Scenario | Rows | Renderer before → after | Layout before → after |
| --- | ---: | ---: | ---: |
| Full refresh | 1,000 | 0.30 / 0.40 → 0.10 / 0.20 | 1.00 / 1.20 → 1.00 / 1.30 |
| Full refresh | 10,000 | 4.90 / 5.70 → 3.00 / 3.80 | 15.10 / 17.80 → 14.50 / 16.30 |
| Search | 10,000 | 1.60 / 29.60 → 0.10 / 29.80 | 0.00 / 110.90 → 0.00 / 110.70 |

Full refresh confirms the benefit of skipping key collections and reorder
work when the same unique IDs stay in the same order. Narrowing can skip
the longest-increasing-subsequence calculation when surviving rows are
already ordered. Search still has a long tail when the full list returns.
Filtering itself was about 0.40 ms median and 1.00 ms p95 after the
change, leaving layout as the largest cost in this screen. These timings
use a standalone Chromium fixture and a forced layout read.

### 10,000-row search before release

The production Chromium issue screen received a repeating sequence of
`input` events. Each variant searched all 10,000 records and displayed the
same total. The third variant rendered only the first 100 matches. Across
six interleaved passes, each variant produced 180 timed events, including
18 that expanded the result back to 10,000. Every event checked the match
count, rendered row count, final row, focused input identity and its draft.

| Variant | All events, total p95 | Expansion, median total | Expansion, median layout |
| --- | ---: | ---: | ---: |
| Render all matches | 141.2 ms | 141.2 ms | 110.3 ms |
| `content-visibility: auto` on each row | 340.8 ms | 333.5 ms | 303.9 ms |
| Render the first 100 matches | 2.2 ms | 1.9 ms | 0.9 ms |

Total includes input dispatch, the renderer flush and a forced layout read
on a local desktop. This fixture does not measure time to paint or a full
virtual list. With all 10,000 rows mounted, filtering took 1.4 ms at p95.
Keeping fewer rows mounted is the useful application-level lever in this
case.

### Browser comparison for 1.0.0

The run after integrating compact row text used React 19.3.1, Solid 2.0.4,
and Preact 11.2.0 with Signals 2.11.4. The Nexus fixture mounts through
`createApp`, `component` and `store`. Preact passes signals directly to text
and flushes its DOM writes before reading layout. Every fixture includes that layout read
when mounting. Fresh-page measurements start after the comparison page has
loaded. These changes make the older tables below historical baselines.

The same-order refresh uses identical prepared arrays of 1,000 replacement
labels. Nexus and React replace the stored array. Solid and Preact write the
labels to existing keyed signals before flushing. The correctness pass checks
every row's text, position, element and text node identity after each
operation, plus empty hosts after disposal. It checks focus for each reorder
independently.

Chromium 158, 1× CPU, medians in milliseconds:

| Renderer | Warm mount | Replace one row | Refresh all labels | Full reverse |
| --- | ---: | ---: | ---: | ---: |
| nexus-dom | 2.5 | 0.5 | 1.3 | 1.4 |
| React | 1.5 | 0.6 | 1.3 | 2.2 |
| Solid | 1.6 | 0.5 | 1.4 | 1.4 |
| Preact Signals | 2.4 | 0.5 | 1.5 | 2.8 |

Firefox and WebKit also passed the row and cleanup checks. In Firefox, all
four renderers kept focus through all three reorders. In the tested WebKit
build without `moveBefore()`, Nexus and React kept focus through all three.
Solid and Preact kept it for last-to-first and lost it for the adjacent
move and full reverse. Nexus's full reverse median was 2 ms in Firefox
and 3 ms in WebKit.

At 4× Chromium CPU throttling, the Nexus warm mount was 10.7 ms, versus
6.3 ms for React, 6.5 ms for Solid and 9.9 ms for Preact Signals. Refreshing
all labels was 5.3 ms, versus 5.6, 5.5 and 6.1 ms, respectively. This is a
CPU-throttled desktop run.

An isolated mount experiment skipped the reconciliation maps and sets that
only matter once a keyed list already has rows. Across 144 interleaved samples
per build and CPU rate, the warm median stayed at 2.30 ms at 1× and moved
from 9.90 to 9.70 ms at 4×. The Chromium correctness gates passed in both
builds. The experiment stayed outside the runtime. The mount diagnostics show
a larger gap between static JSX and keyed rows with static fields, so further
profiling should measure row allocation before splitting the reconciliation
path.

The Chromium forced-GC probe at 10,000 rows measured about 446 B/row for
the Nexus one-field case, 652 B/row for two fields, 232 for React, 563 for
Solid and 1,812 for the Preact direct-text fixture. These are retained JS
heap deltas. The earlier Preact row-component measurements used a different
binding path, and native DOM memory is outside this probe.

### Cost of creating a keyed row

A controlled Chromium 158 production fixture mounted the same `span` tags
with an ID and one text node. Its four variants used native DOM, a static
JSX array, public `.each()` reading plain row values, and public `.each()`
with one live text binding. Layout was timed separately. Each row count
and variant had 48 measured mounts after 12 warmups. Variant order was
interleaved. Retained heap deltas are the median of five forced-GC probes
and exclude native DOM memory.

| Variant | Create 1,000 rows, ms | Create 10,000 rows, ms | JS heap at 10,000, B/row |
| --- | ---: | ---: | ---: |
| Native DOM | 0.50 | 4.40 | 32 |
| Static JSX | 0.50 | 5.50 | 82 |
| `.each()`, static text | 1.10 | 12.60 | 330 |
| `.each()`, one live text binding | 1.20 | 13.00 | 539 |

At 10,000 rows, the forced layout median was 9.7–9.9 ms across variants.
The keyed variants in the table initialize the store inside the mount.
At 10,000 rows, the Nexus variants returned within 1 KiB of baseline after
disposal in this probe.

In a second interleaved run, the static JSX median was 5.6 ms before
layout. Opening the store before the timer moved the static keyed case
from 11.9 to 8.7 ms and the live keyed case from 12.8 to 9.4 ms. Once the
store is open, the differences against static JSX amount to about
0.31 μs per row for keyed work and another 0.07 μs per row for the live
text path. These are differences of medians, and the live-binding delta
is small relative to the spread of mount samples.

The CPU profile pointed to store resolution before `.each()` mounts.
Two instrumented `structuredClone` calls took 3.0 ms median at 10,000 rows
and 0.3 ms at 1,000 rows. Nexus State clones the declared data for the
pristine reset snapshot and for the store's live state. That work is
separate from constructing the keyed rows.

The paired heap probe also opened the store before taking its baseline.
Ten thousand rows used about 82 B/row for static JSX, 226 B/row for
static keyed rows, and 434 B/row for keyed rows with live text. This
isolates an increment of 144 B/row for keyed work and 208 B/row for the
live text path. After removing the list root, the existing app was
still open and the residual heap delta was 27–28 KiB.

Separate batches of 100,000 objects isolate the constructors. Building an
`Owner` with its keyed ID path took 2.5 ms median. `createMutableLiveItem`
took 1.0 ms median with owners prepared in advance. The array-write control
took 0.1 ms. After subtracting the retained control array slots, the owner
cost about 72 B and the live-item factory output about 88 B. The latter
includes the proxy, controller, row context, and result object. The complete
keyed row may retain only some of them. The factory timings isolate
allocation and key encoding from DOM construction and rendering.

### Initial state and direct row text experiments

Two local prototypes were measured independently in Chromium production
builds. One copied a guarded tree of plain data into the live state and
reset snapshot in one traversal. The other gave a direct row text binding
one object to serve as its field listener, scheduler token and owner cleanup.
Public subscriptions and computed bindings used their usual paths.

| Store-only metric | Current | Paired copy |
| --- | ---: | ---: |
| Store creation, 1,000 rows | 0.30 ms | 0.13 ms |
| Store creation, 10,000 rows | 2.51 ms | 1.30 ms |
| Public mount before layout, 1,000 rows | 1.20 ms | 1.00 ms |
| Public mount before layout, 10,000 rows | 12.20 ms | 10.70 ms |

Store-only medians came from 32 interleaved groups of ten creations.
The public mount medians came from 64 samples per build and row count.
The paired copy preserved store isolation and partial and repeated reset
for plain data. Its native fallback passed checks for cycles, shared
references, built-ins, sparse arrays and getter calls. A nested `Proxy`
exposed a compatibility difference. The current shallow fallback retains
the proxy reference when native cloning fails. The prototype could accept
the proxy and copy it as a plain object. That difference rules out a
transparent switch for arbitrary store state.

| One live text binding per row | Current | Binding object |
| --- | ---: | ---: |
| Retained JS heap, 1,000 rows | 592 B/row | 446 B/row |
| Retained JS heap, 10,000 rows | 540 B/row | 404 B/row |
| Mount before layout, 10,000 rows | 12.60 ms | 12.20 ms |
| Update all text bindings, 10,000 rows | 1.10 ms | 1.00 ms |

Heap values are medians of five forced-GC probes. Mount used 48 samples
per build and size, and the update cases used 240. Single-row updates
were near the timer's resolution. A repeat measured 2.50 to 1.27 ms for
10,000-row store creation and the same 540 to 404 B/row for text. The
text mount and update p95 varied across runs. The repeat kept the same
bulk-update median in both builds. The text prototype passed TypeScript,
128 tests, and client and hydration checks in Chromium, Firefox and
WebKit. The targeted test covers two bindings to one field, propagation
of text conversion errors, and cancellation of pending writes when the
root is disposed from a field subscriber. A separate retention check ran
24 mount/dispose cycles of 10,000 rows, with two animation frames before
sampling. Both builds returned to the baseline DOM node count at each
checkpoint. Final JS heap deltas were about 237 KiB and 49 KiB,
respectively.

The direct text binding was then integrated in `nexus-dom`. The public
fixture against the previous runtime repeated the 10,000-row heap result
(540 to 404 B/row), with a bulk-update median of 1.10 to 1.00 ms.
The latest mount p95 was 15.30 versus 18.50 ms, and earlier runs moved in
both directions. The retained-heap reduction is the measured benefit.
The full gzip bundle including Nexus State grew by 179 bytes.
The integration passed `npm run check`, packaged browser checks and the
SSR dogfood in Chromium, Firefox and WebKit.

The paired-copy prototype remains a standalone experiment because of the
`Proxy` fallback difference. Run
`node experiments/initial-state-snapshots.mjs` to compare the copy paths
and reproduce the difference. The command measured 2.47 and 1.36 ms
per pair at 10,000 rows in its local Chromium run.

### Follow-ups after compact row text

The Chromium public-component probe at 10,000 rows separated a static row,
live text, a live `data-id` attribute, and both bindings. The medians of
three forced-GC probes were:

| Binding | Component with no tracked state read, B/row | Component with a tracked state read, B/row |
| --- | ---: | ---: |
| None | 367 | 478 |
| Text | 441 | 549 |
| Attribute | 568 | 678 |
| Text and attribute | 689 | 798 |

Two further A/B experiments ran in isolated Chromium builds. The first used
a shared listener and cleanup object for direct row bindings to `data-*`
and `aria-*` attributes. The measured case used one live `data-label` per
row. At 10,000 rows it reduced retained JS heap from 529 to 392 B/row in
both runs. Mount before layout improved by 0.5–0.9 ms in the two runs,
whereas bulk-update latency varied. Client and hydration gates checked
value, element identity, update context and cleanup. This is a candidate
for applications with heavily bound lists.

The second experiment passed the initial direct binding text into
`createTextNode()`, removing a separate property write. The 1,000-row
median stayed at 1.2 ms. At 10,000 rows the first run moved from 12.2 to
11.7 ms and the repeat from 12.2 to 12.5 ms. The experiment did not
establish a stable mount gain.

### Interactive attribute workload and lazy ID paths

The comparison runner now validates a 10,000-row public `.each()` fixture
in every browser after the regular measurements. Each row has a live
`data-status`, a button with live `aria-pressed`, and an uncontrolled input.
The gate checks every attribute after a bulk update, preserves a focused
draft across reordering, and checks removal and update provenance.
Chromium, Firefox and WebKit passed.

In a separate Chromium production A/B, the compact attribute listener ran
on the same fixture. Each build contributed 48 mount samples, 120 bulk
updates and five forced-GC probes per size. The bulk update changes every
status and moves the pressed state to another row. Mount time below
excludes the layout read.

| 10,000 rows | Current | Compact attribute listener |
| --- | ---: | ---: |
| Mount, median / p95 | 29.5 / 34.7 ms | 28.7 / 32.2 ms |
| Bulk update, median / p95 | 2.1 / 4.3 ms | 2.0 / 2.8 ms |
| Retained JS heap | 776 B/row | 508 B/row |

A second A/B deferred construction of the keyed owner ID path until an
ID or child path needed it. The 1,000-row public text-list mount included
layout and supplied 144 interleaved samples per build and CPU rate.
The median stayed at 2.30 ms at 1× and moved from 9.60 to 9.70 ms at 4×.
Both prototypes passed TypeScript and the unit suite.

The compact attribute binding was integrated. A repeat with the release code
at 10,000 rows measured 777 to 508 B/row, 29.8 to 28.5 ms for mount before
layout, and 2.1 to 1.9 ms for the bulk update. The round-trip test hydrates
`data-status` and `aria-pressed`, checks removal on a null value, and disposes
the root while an attribute write is pending. The lazy ID path remains an
isolated experiment.

### Compact direct row properties

The compact listener extends to direct row-field bindings for element
properties and attributes. The existing property writer still chooses the
DOM operation. Only a style binding retains its previous committed value.
Hydration preserves edits to value, checked state and selection through
the same form checks as the general binding path. The comparison gate now
includes an unprefixed status, title, style and checked state alongside
the prefixed attributes.

Two interleaved Chromium A/B runs compared the implementation with
`v1.0.0` on 10,000 rows. Each row has six direct row bindings
(`data-status`, `status`, `title`, `style`, `aria-pressed` and `checked`).
The run used 48 mounts, 120 refreshes and five forced-GC heap probes per
build. Mount timings exclude layout.

| Metric | v1.0.0 | Compact row properties |
| --- | ---: | ---: |
| Retained JS heap | 1,661 B/row | 1,143 B/row |
| Mount, first run / repeat | 53.0 / 52.4 ms | 53.0 / 51.1 ms |
| Bulk refresh, first run / repeat | 12.0 / 11.5 ms | 11.1 / 10.3 ms |

The regression test covers keyed hydration, text input, checkbox and
select edits, custom attributes, SVG attributes and style cleanup after
coalesced updates. The retained heap reduction is the most consistent
result. Computed values continue to use the subscription path that
reports computation errors. The full gzip bundle including Nexus State
grew by 14 bytes. The updated matrix and packaged SSR smoke passed in
Chromium, Firefox and WebKit.

### November 24 browser comparison

Production builds, 1,000 keyed rows, one local desktop run at 1× CPU.
Chromium medians in milliseconds:

| Renderer | First mount | Warm mount | Last to first | Full reverse |
| --- | ---: | ---: | ---: | ---: |
| nexus-dom | 12.0 | 1.5 | 0.7 | 1.8 |
| React | 13.4 | 1.5 | 2.7 | 2.7 |
| Solid | 12.3 | 1.6 | 0.7 | 1.7 |
| Preact Signals | 14.2 | 2.1 | 0.9 | 4.4 |

All four preserved focus in Chromium and Firefox. In WebKit, where
`moveBefore()` was unavailable, nexus-dom and React preserved focus in the
tested reorder. At 10,000 rows, the Chromium JS heap probe measured about
723 B/row for nexus-dom with one live field, 1,029 with two, 566 for Solid
and 755 for Preact Signals. The probe excludes native DOM memory.

The automated Headless Chrome benchmark covers exact row replacement, adjacent
swap, generic/LIS and exact/context last-to-first moves, full reverse and stable
dynamic branches with forced layout. Exact move is currently around `0.5 ms`
median versus `1.4 ms` for rebuilding 1,000 rows; full reverse remains roughly
equal. Keep the jsdom discrepancy as evidence that browser measurements,
identity semantics and multiple reorder shapes all matter.

That run's isolated Rollup/Terser ESM benchmark measured roughly `9.14 KB
gzip` for `bind`, `render` and `createDOMRenderer`, `12.31 KB` for `createApp`,
and `12.72 KB` for the full main entry with `nexus-state` externalized.
The same full entry is `14.24 KB gzip` with the tree-shaken dependency bundled.
The server entry is `7.30 KB` externalized
or `8.38 KB` with `nexus-state`. Track these separately from the playground
bundle.

The browser runner includes a forced-GC retention probe. The first warm 20-cycle
mount/update/dispose run left zero fixture nodes and about `7 KiB` heap delta;
use it only as a regression baseline because browser heap measurements vary.

The separate production comparison runner covers nexus-dom, React, Solid and
Preact Signals. Each adapter has correctness gates for row count, text update,
DOM identity, focus and keyed order before timing. Mount samples are warmed and
run through balanced permutations so one renderer does not consistently pay for
JIT or preceding allocation. After batching initial keyed construction into one
staging fragment, the current warm Chrome median for 1,000 rows is roughly `1.6
ms` for nexus-dom, `1.5 ms` for React, `1.6 ms` for Solid and `1.9 ms` for Preact
Signals. Fresh-page first-call mount is reported separately from this warm
steady-state result; full network-cold navigation is still unmeasured.

Initial keyed rows now share one staging `DocumentFragment` instead of creating
and transferring one fragment per row. On the balanced Chrome mount benchmark,
the A/B median improved from roughly `2.0 ms` to `1.6 ms` for 1,000 reactive
rows at a cost of about `0.11 KB gzip`.

The comparison runner also measures JS heap after forced GC at 1,000 and 10,000
rows, and again after disposal. The current optimized one-field keyed model uses
about `6.5 MiB` for 10,000 mounted rows and returns to baseline after disposal;
native DOM memory is not represented by `JSHeapUsedSize`, so direct-DOM values
are only a JS-object baseline.

The same production workload passes in Firefox and WebKit. Firefox exposes
`moveBefore()` and retains focus naturally. WebKit does not; a constrained LIS
and neighbor-shifting exact move keep the focused block stationary. WebKit now
retains focus for nexus-dom in the benchmark where Solid and Preact Signals do
not. Absolute Firefox/WebKit timings have coarser resolution than Chrome and are
used mainly for relative behavior and regression detection.

The CPU-throttled Chrome workload uses a 4x CDP slowdown. In the current run,
nexus-dom had the lowest fresh-page first-mount median (`16.9 ms`) and its warm
1,000-row mount (`6.4 ms`) stayed near React (`6.9 ms`) and Solid (`7.3 ms`).
Full reverse was `6.7 ms`, compared with Solid `6.3 ms`, React `11.0 ms` and
Preact Signals `17.6 ms`. This isolates CPU pressure on the desktop browser; it
does not model a phone's memory, GPU, thermal limits or network.

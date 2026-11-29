![nexus-dom banner](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/banner-logo.png)

<h2></h2>

### Table of contents

- [About](#about)
- [Installation](#installation)
- [Quick start](#quick-start)
- [API](#api)
- [Recipes](#recipes)
- [License](#license)

<h2></h2>

### About

`nexus-dom` combines JSX rendering and shared application state in one
package. Declare a store once and use its data and actions from any component
that declares it as a dependency. A toolbar, a list and a details panel can
share the same store across the component tree. Each app creates its own
instance of a store on first use and disposes its resources with the app.
Stores are powered by [`nexus-state`](https://github.com/voodoofugu/nexus-state).
Import `persist` and the `UpdateContext` type from `nexus-dom` when you need
persistence or update metadata. See [State integration](#state-integration).

Read `state` to build JSX with ordinary JavaScript. Use `$` to bind a store
field directly to text or a DOM property, and `select()` to derive a binding
from several fields. Both approaches use the same store. For example, a task
list can preserve its DOM rows when tasks move and update a title in place
while the user edits it.

The same components can render to HTML on the server. In the browser,
hydration attaches events and bindings to the existing DOM and restores
store state from the server.

<h2></h2>

### Installation

```bash
npm install nexus-dom
```

<h2></h2>

### Quick start

Set your JSX transform to the automatic runtime and use `nexus-dom` as the
import source. The generated code imports from `nexus-dom/jsx-runtime`.

Add `<div id="app"></div>` to your page and mount the counter in your TSX entry.

```tsx
import { component, createApp, store } from "nexus-dom";

const counter = store({ state: { count: 0 } });

const Counter = component(
  ({ $ }) => (
    <button onClick={() => $.count.set((count) => count + 1)}>
      Clicks: {$.count}
    </button>
  ),
  [counter],
);

const app = createApp(<Counter />, "#app");
```

Call `app.dispose()` when removing the application.

<h2></h2>

### API

<details><summary><b><code>nexus-dom</code></b></summary>
<br>
<ul><div>

###### **— APPLICATION —**

<details><summary><b><code>createApp</code></b></summary>
<br>
<ul><div>

**Description:**

Creates an app with its own stores and rendering roots. Pass a view and a
target to mount immediately. Use `createApp()` to mount later or to hydrate.
`app.dispose()` releases all the app's roots and store resources.

**Parameters:**

- `view` and `target` mount the first root into an element or a selector.

<br>

**Example:**

```tsx
const app = createApp(<App />, "#app");
```

<details><summary><b>Mount in two steps</b></summary>
<br>
<ul><div>

`app.render(view, target, options?)` accepts renderer options and returns a
root handle with its own `dispose()` and `flush()`. Each call appends a new
root, even when the target already has one. To replace a root, dispose its
handle before calling `app.render()` again.
Updates run in a microtask by default. Set `schedule: "animationFrame"`
to align updates with paint or `schedule: "manual"` to flush them yourself.

Use `app.onCleanup(cleanup)` to release an app-wide resource on disposal.
If a cleanup throws, disposal still releases the remaining resources.
Multiple failures are reported as an `AggregateError`.

```tsx
const app = createApp();
const root = app.render(<App />, "#app");
root.dispose();
app.dispose();
```

</div></ul>
</details>

</div></ul>
</details>

<details><summary><b><code>onCleanup</code></b></summary>
<br>
<ul><div>

**Description:**

Registers cleanup while a plain function component renders. The renderer
calls it when that component's render scope is disposed.

**Parameters:**

- `cleanup` runs when the owner is disposed.

<br>

**Example:**

```tsx
import { onCleanup } from "nexus-dom";

function SearchInput({ onResize }: { onResize: ResizeObserverCallback }) {
  let observer: ResizeObserver | undefined;
  onCleanup(() => observer?.disconnect());

  return (
    <input
      type="search"
      ref={(node) => {
        if (!node) return;
        observer = new ResizeObserver(onResize);
        observer.observe(node);
      }}
    />
  );
}
```

> **✦ Note:** For app-scoped store resources, return a cleanup from
> `store().setup` or `store().mount`, or use their `onCleanup` callback.

</div></ul>
</details>

###### **— STORES AND COMPONENTS —**

<details><summary><b><code>store</code></b></summary>
<br>
<ul><div>

**Description:**

Declares a lazy store. Components that use the same descriptor in one app
share its instance. Its resources live until `app.dispose()`, including
when an individual root is removed.

**Parameters:**

- `options` defines initial `state`, optional `acts`, `refs`, `setup` and `mount`.
- `dependencies` (optional) lists other stores available to actions and callbacks.

<br>

**Example:**

```ts
import { store } from "nexus-dom";

const preferences = store({
  state: { compact: false },
  acts: ({ reset }) => ({
    resetPreferences: () => reset("compact"),
  }),
});
```

> **✦ Note:** Both hooks run on the client. `setup` prepares the first render.
> `mount` runs after DOM insertion or hydration. Both can return a cleanup.
> For persistent preferences, see [State integration](#state-integration).

</div></ul>
</details>

<details><summary><b><code>createActs</code></b></summary>
<br>
<ul><div>

**Description:**

Defines an action slice you can keep in a separate file. Pass one slice or
an array of slices to `store({ acts })`. Within an action method, `this`
contains the actions from all slices in the store.
Together the slices should define every method in the shared actions type.
Give each action a unique name. If two slices use the same name, the store
reports `DUPLICATE_ACTION` with the action name and both slice positions.

**Parameters:**

- `create` receives the same context as inline `acts`, including `get`,
  `set`, `reset`, `refs`, `list` and `dependencies`.

<br>

**Example:**

```ts
// counter.acts.ts
import { createActs } from "nexus-dom";

type CounterState = { count: number };
type CounterActs = { increment(): void };

export const counterActs = createActs<CounterState, CounterActs>(({ get, set }) => ({
  increment() {
    set({ count: get("count") + 1 });
  },
}));
```

```ts
// counter.store.ts
import { store } from "nexus-dom";
import { counterActs } from "./counter.acts.js";

export const counter = store({ state: { count: 0 }, acts: counterActs });
```

</div></ul>
</details>

<details><summary><b><code>component</code></b></summary>
<br>
<ul><div>

**Description:**

Defines a JSX component with optional store dependencies. The callback receives
its store scope and JSX props.

**Parameters:**

- `render` receives `{ state, $, select, acts, refs, id }` and the JSX props.
- `stores` (optional) accepts an array for flat access or a named object for
  namespaced access.

<br>

**Example:**

```tsx
const title = store({ state: { text: "Issues" } });

const Title = component(({ state }) => <h1>{state.title.text}</h1>, { title });
```

<details><summary><b>Read state in render and event handlers</b></summary>
<br>
<ul><div>

`state` gives you readonly store values. During render, reads track the
top-level field in a flat scope or the store namespace in a named scope.
Later reads, such as inside a click handler, get the current value without
adding a subscription.

| Stores passed to `component` | Read | What can rerender the component |
| --- | --- | --- |
| `[counter]` | `state.count` | A change to `count` |
| `{ counter }` | `state.counter.count` | A change anywhere in `counter` |

```tsx
const Count = component(({ state }) => (
  <button onClick={() => console.log(state.count)}>{state.count}</button>
), [counter]);
```

The JSX read updates the button text. The click handler reads the latest
count, even if the DOM update is still scheduled. A variable such as
`const count = state.count` holds the value read at assignment. Use
`state.count` inside the handler to read again. Use `$` when you want a
live binding in JSX.

</div></ul>
</details>

<details><summary><b>TypeScript Snippet:</b></summary>
<br>
<ul><div>

Store types are inferred. Add a type to the second parameter to declare props.

```tsx
const Title = component(
  ({ state }, { subtitle }: { subtitle: string }) => (
    <h1>
      {state.title.text} · {subtitle}
    </h1>
  ),
  { title },
);

// <Title subtitle="Open" />
```

</div></ul>
</details>

</div></ul>
</details>

<details><summary><b><code>componentScope</code></b></summary>
<br>
<ul><div>

**Description:**

Creates components with a shared map of stores. Each component resolves only
the stores it accesses. The component factory can add local entries.

**Parameters:**

- `stores` names the shared descriptors. Names become keys under
  `state`, `$`, `acts` and `refs`.

<br>

**Example:**

```tsx
const workspaceComponent = componentScope({ title, preferences });

const Heading = workspaceComponent(
  ({ state }) => (
    <h1>
      {state.title.text}: {state.subtitle.text}
    </h1>
  ),
  { subtitle: store({ state: { text: "Open" } }) },
);
```

> **✦ Note:** Reading `state.title.text` tracks the whole `title` store.
> `$.title.text` binds one field. Use `select(({ title }) => title.text)`
> to track only that field. The same `select()` can read across several stores. JSX
> parent-child nesting leaves the child's declared scope unchanged.

</div></ul>
</details>

<details><summary><b><code>id</code></b></summary>
<br>
<ul><div>

**Description:**

A stable DOM ID string for the component instance. Add a suffix for
another element in the same component.

<br>

**Example:**

```tsx
const Field = component(({ id }) => {
  const hintId = `${id}-hint`;
  return (
    <>
      <label for={id}>Email</label>
      <input id={id} type="email" aria-describedby={hintId} />
      <p id={hintId}>Use your work address.</p>
    </>
  );
});
```

> **✦ Note:** Each component instance has its own ID, generated on first read.
> With hydration enabled, the browser reads the root ID prefix from the HTML.

</div></ul>
</details>

###### **— LIVE BINDINGS —**

<details><summary><b><code>$.field.set</code></b></summary>
<br>
<ul><div>

**Description:**

Writes a field declared in `store()`. The change reaches both plain-state
readers and live bindings.

**Parameters:**

- `value` is the next value or a function that receives the current value.
- `context` (optional) labels the update for diagnostics.

<br>

**Example:**

```tsx
<button onClick={() => $.count.set((count) => count + 1)}>{$.count}</button>
```

> **✦ Note:** A function passed to `.set()` runs as an updater. To store a
> function as the value, return it from the updater, as in
> `$.callback.set(() => nextCallback)`.

</div></ul>
</details>

<details><summary><b><code>select</code></b></summary>
<br>
<ul><div>

**Description:**

Derives a live binding from the state fields read by a callback. Named
stores use the same shape as `state`. The derived binding updates where
it is used in JSX.
Keep the callback free of side effects. It can run more than once during
mount or when the renderer attaches a subscription.
Reading a named store as a whole, for example by enumerating its keys, tracks
that store as a whole.

**Parameters:**

- `project` reads store values and returns the derived value.
- `isEqual` (optional) compares the previous and next value. The default
  is `Object.is`.

<br>

**Example:**

```tsx
const Total = component(({ select }) => (
  <output>{select(({ price, quantity }) => price * quantity)}</output>
), [cart]);
```

</div></ul>
</details>

<details><summary><b><code>LiveValue.if</code></b></summary>
<br>
<ul><div>

**Description:**

Shorthand for choosing between two branches with `.branch()`. It keeps the
active branch mounted while the binding's truthiness stays the same.

**Parameters:**

- `truthy` is the JSX to mount for a truthy value.
- `fallback` is optional JSX for a falsy value.

<br>

**Example:**

```tsx
<main>{$.authorized.if(<Profile />, <Login />)}</main>
```

> **✦ Note:** JSX expressions used as arguments evaluate normally. Component
> bodies run when their branch mounts. Use `.branch()` when the branch needs
> the current value.

</div></ul>
</details>

<details><summary><b><code>LiveValue.branch</code></b></summary>
<br>
<ul><div>

**Description:**

Builds a local JSX branch from the current live value. The rest of the
component stays mounted when the branch updates.

**Parameters:**

- `project` receives the current value and returns JSX.
- `options.key` (optional) runs `project` again only when the key changes.
  Live bindings already mounted inside the branch can still update.

<br>

**Example:**

```tsx
<main>
  {$.selectedIssueId.branch((issueId) =>
    issueId === null ? <p>Select an issue</p> : <IssueDetails issueId={issueId} />
  )}
</main>
```

> **✦ Note:** For ordinary JSX conditions, use a ternary with `state` inside
> a tracked component.

</div></ul>
</details>

<details><summary><b><code>LiveValue.each</code></b></summary>
<br>
<ul><div>

**Description:**

A shorthand for rendering a reactive array. With `.branch(items => items.map(...))`,
the array is rendered as one branch. With `.each()`, each row has its own
key and lifecycle. Moving an item keeps its row, updating an item under the
same key updates its live fields, and removing a key disposes its row.
When the containing component rerenders, a list at the same position keeps
compatible rows for the same live array or a new `select()` result from
the same store scope. Filtered lists keep the rows whose IDs still appear
in the result. Use a different surrounding JSX `key` if that position can
switch between unrelated collections with overlapping IDs.

**Parameters:**

- `project(item, row)` returns JSX. Read `row.id` when you need the generated
  DOM ID for that row.

<br>

**Example:**

In a component that uses the `taskStore` below, read bindings from `$`
and call the store's action through `acts`.

```tsx
<ol>
  {$.tasks.each((task) => (
    <li>
      {task.title}
      <button onClick={() => acts.moveToFront(task.id.get())}>Move to front</button>
    </li>
  ))}
</ol>
```

Each row has an internal identity. The renderer uses a unique `id` field
when available. With no unique `id`, operations such as
`list(key).move(...)` can preserve the row directly. When the whole array is
replaced, a row can be reused if its value matches uniquely. Ambiguous or
new values get new rows.

If your API uses another name for a stable identifier, such as `slug`,
map it to `id` when preparing the store data.

For a list of strings or numbers, use the item itself as the binding.

```tsx
{$.tags.each((tag) => <li>{tag}</li>)}
```

If you need a DOM ID for the row, read it from the callback's second argument.

```tsx
{$.tags.each((tag, { id }) => <li id={id}>{tag}</li>)}
```

To hide a completed task in its row, use its live `done` field.

```tsx
{$.tasks.each((task) => task.done.if(null, <li>{task.title}</li>))}
```

> **✦ Note:** The row callback receives live bindings. Use `task.done.if(...)`
> to update the row when `done` changes.
>
> `task.id` is the binding for the store's own `id` field. Use
> `task.$field("get")` for fields that overlap a live-value method.

Inside a component, use `select()` to derive a filtered array for the list
and other bindings such as the number of open tasks.

```tsx
const openTasks = select(({ tasks }) => tasks.filter((task) => !task.done));

return (
  <section>
    <p>Open tasks: {openTasks.map((tasks) => tasks.length)}</p>
    <ul>{openTasks.each((task) => <li>{task.title}</li>)}</ul>
  </section>
);
```

</div></ul>
</details>

<details><summary><b><code>list</code></b></summary>
<br>
<ul><div>

**Description:**

Call `list(key)` in a store action to update an array field in that store.
`list("tasks").move(1, 0)` moves the second task to the first position and
writes the resulting array to `state.tasks`. A direct `$.tasks.each(...)`
binding can use the operation to move the existing DOM row without scanning
every key. A filtered or sorted binding reconciles its own resulting array.

**Parameters:**

- `key` selects an array field in the store.

**Methods:**

Indices start at zero.

- `append(...items)` adds items at the end.
- `insert(index, ...items)` inserts items at an index.
- `remove(index, count?)` removes items starting at an index. The default count is one.
- `move(from, to)` moves one item to its new index.
- `replace(index, item)` replaces one item.
- `reverse()` reverses the array.
- `batch(run)` runs several commands synchronously as one list update.

<br>

**Example:**

```ts
const taskStore = store({
  state: { tasks: [{ id: 1, title: "Review" }, { id: 2, title: "Publish" }] },
  acts: ({ get, list }) => ({
    add(task: { id: number; title: string }) {
      list("tasks").append(task);
    },
    moveToFront(id: number) {
      const index = get("tasks").findIndex((task) => task.id === id);
      if (index > 0) list("tasks").move(index, 0);
    },
  }),
});
```

For an array computed with `filter`, `map` or `toSorted`, an ordinary store
`set({ tasks: nextTasks })` works with `.each()`. It matches rows by key.

Use the batch callback's second argument to read the array after pending
commands. The action's `get("tasks")` reads the committed store. Finish
the commands synchronously within the callback.

```ts
list("tasks").batch((tasks, getTasks) => {
  tasks.remove(0);
  const index = getTasks().findIndex((task) => task.id === 2);
  if (index > 0) tasks.move(index, 0);
});
```

> **✦ Note:** Update the same array through the batch commands until the
> callback returns. A direct write to that array causes `LIST_BATCH_CONFLICT`.
> The direct write stays committed and the pending commands are discarded.

</div></ul>
</details>

###### **— ERROR RECOVERY —**

<details><summary><b><code>ErrorBoundary</code></b></summary>
<br>
<ul><div>

**Description:**

Replaces a failed branch with fallback UI. `reset()` renders the children
again with current state.

**Parameters:**

- `children` is the protected subtree.
- `fallback` accepts JSX or a callback that receives the error and reset function.

<br>

**Example:**

```tsx
<ErrorBoundary
  fallback={(error, reset) => (
    <button onClick={reset}>{String(error)}. Try again</button>
  )}
>
  <Editor />
</ErrorBoundary>
```

> **✦ Note:** The boundary handles initial render and scheduled rendering
> updates, including failures in `.map()` and `select()` bindings used by
> the subtree. Handle event-handler and asynchronous errors at the call site.

</div></ul>
</details>

<a id="state-integration"></a>

###### **— STATE INTEGRATION —**

`nexus-dom` re-exports `persist` and the `UpdateContext` type from
`nexus-state`. Use them with the stores you declare through `store()`.

<details><summary><b><code>persist</code></b></summary>
<br>
<ul><div>

**Description:**

Restores saved store state and writes later changes to synchronous storage.
Call it from `store({ mount })` to restore values after the first render or
hydration. Return its cleanup so `app.dispose()` stops persistence.

**Parameters:**

- `nexus` is the store instance passed to `mount`.
- `options.key` is the storage key.
- `options.include` selects state fields. Omit it to save the whole state.
- `options.storage` defaults to `localStorage` when available. You can pass
  `sessionStorage` or a synchronous adapter with `getItem`, `setItem` and
  `removeItem`.
- `options.version` and `options.migrate` let you update older saved state.
- `options.debounce` groups writes within a delay in milliseconds. Cleanup
  and `pagehide` flush a pending write.
- `options.onError` receives storage and JSON errors.

<br>

**Example:**

```ts
import { persist, store } from "nexus-dom";

const preferences = store({
  state: { compact: false, filter: "" },
  mount({ nexus }) {
    return persist(nexus, { key: "app-preferences", include: ["compact"] });
  },
});
```

> **✦ Note:** The store starts with its declared state or its SSR snapshot.
> Saved values are applied when the first component using the store mounts.
> The restore carries `source: "storage"` in its update context.

</div></ul>
</details>

<details><summary><b><code>UpdateContext</code></b></summary>
<br>
<ul><div>

**Description:**

A TypeScript type for metadata attached to a store update. Actions can
pass it to `set()`, and store subscribers can read it.

**Parameters:**

- `source` identifies where the update came from.
- `meta` optionally carries application data such as a request ID.

<br>

**Example:**

```ts
import { store, type UpdateContext } from "nexus-dom";

const profile = store({
  state: { name: "" },
  acts: ({ set }) => ({
    applyServerName(name: string, requestId: string) {
      const context: UpdateContext = { source: "server", meta: { requestId } };
      set({ name }, context);
    },
  }),
});
```

</div></ul>
</details>

</div></ul>
</details>

<details><summary><b><code>nexus-dom/server</code></b></summary>
<br>
<ul><div>

<details><summary><b><code>renderToString</code></b></summary>
<br>
<ul><div>

**Description:**

Renders JSX to HTML synchronously. The browser can adopt that HTML with
`app.hydrate()` and attach subscriptions, events and refs.

**Parameters:**

- `view` is the JSX tree.
- `options.hydration` adds the markers, root ID prefix and any store snapshots.
- `options.idPrefix` sets the prefix input for stable component IDs.

<br>

**Example:**

```tsx
// Server
import { renderToString } from "nexus-dom/server";

const html = renderToString(<App />, { hydration: true });
```

```tsx
// Client, with the server HTML already in #app
import { createApp } from "nexus-dom";

const app = createApp();
app.hydrate(<App />, "#app");
```

> **✦ Note:** Render the same initial tree on the server and client. Lazy-store
> snapshots must be JSON-safe. The browser receives them in the HTML, so keep
> credentials and server-only data outside those stores.

> **✦ Note:** If a user edits a form field before hydration, its changed value,
> checked state or selection survives the first binding write. Hydration
> leaves the store as it was and does not dispatch an input event. Use the
> usual `onInput` or `onChange` handler to save edits after hydration. A
> later change to the bound store field updates the control normally.

If you render multiple roots into one page, give each a distinct server
`idPrefix`. Use a fresh client app for each root with lazy-store snapshots.
A DOM mismatch reports `HYDRATION_MISMATCH` through `onError` if provided,
then mounts the root again.

</div></ul>
</details>

</div></ul>
</details>

<h2></h2>

### Recipes

<details><summary><b>Choose between <code>state</code> and <code>$</code></b></summary>
<br>
<ul><div>

| Read                      | What updates                                                |
| ------------------------- | ----------------------------------------------------------- |
| `state.count`             | The component reruns when this key changes in a flat scope. |
| `state.preferences.theme` | The component reruns when the observed store changes.       |
| `$.count`                 | The attached text or property updates directly.             |

Use `$.count.map(format)` to derive a binding from one field. Use
`select(({ price, quantity }) => price * quantity)` to derive one
from several fields.

<br>

**Example:**

```tsx
const Panel = component(
  ({ state, $ }) => (
    <section>
      <h2>{state.expanded ? "Details" : "Summary"}</h2>
      <p>Updates: {$.count}</p>
    </section>
  ),
  [panelStore],
);
```

> **✦ Note:** A rerun patches compatible local DOM in place. A structural
> change can replace the owned branch.

</div></ul>
</details>

<h2></h2>

### License

[MIT](./LICENSE)

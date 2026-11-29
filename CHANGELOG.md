# Changelog

## 1.0.0

- Render standard JSX with fine-grained DOM bindings, tracked components and keyed lists.
- Declare stores with `store` and share lazy namespaces through `componentScope`.
- Mount the first root with `createApp(view, target)` and switch live branches with `.if(...)` or `.branch(...)`.
- Render lists with `.each(project)`. Unique item IDs identify rows. The callback's second argument provides the generated DOM ID on demand.
- Keep compatible list rows across component rerenders and handle failures in live calculations through the renderer.
- Read the pending array in a `list.batch()` callback. Use the store's `set()` to replace an array.
- Configure application state, actions and refs with `store()`.
- Use `createActs()` to split store actions across files and `select()` to derive live bindings.
- Keep compatible rows when a tracked component recreates a filtered list and report duplicate action names across slices.
- Use `component` and `componentScope` in place of the pre-release `app.view` method.
- Read a stable `id` string in components. Hydration reuses the root prefix and JSON store snapshots from the server HTML.
- Install ESM or CommonJS with declarations for each module format.

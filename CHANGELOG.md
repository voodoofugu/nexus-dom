# Changelog

## 1.0.1

- Add a documentation site generated from the README and public JSDoc, with API navigation, search and theme controls.
- Link the documentation from the README and add site build, check, preview and deployment commands.

## 1.0.0

First public release.

- Render JSX with tracked components, direct DOM bindings, live branches and local error boundaries.
- Declare shared state, actions and refs with `store()`. Use `componentScope()` for named store access, `createActs()` to compose actions and `select()` to derive bindings.
- Render keyed lists with `.each()`. Compatible rows keep their DOM, focus and input when the list updates. Direct row bindings update text, attributes, styles and form properties in place. Use `list()` for explicit array operations.
- Render HTML on the server and hydrate it in the browser with stable IDs and JSON store snapshots. Initial form values are available in server HTML. Hydration preserves edits made before JavaScript runs, and later binding updates still apply.
- Use ESM or CommonJS with TypeScript declarations for both formats.

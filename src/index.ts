import { persist as persistState, type Nexus, type PersistOptions } from "nexus-state";

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***persist***:
 * restores saved store state and writes later changes to storage.
 * @description
 * Call it in `store({ mount })` to restore saved values after the first
 * render or hydration. Return the cleanup so `app.dispose()` stops persistence.
 * @param nexus the store instance passed to `mount`.
 * @param options storage key, selected state fields and optional storage adapter.
 * @returns a function that stops persisting the store.
 * @example
 * ```ts
 * import { persist, store } from "nexus-dom";
 *
 * const preferences = store({
 *   state: { compact: false },
 *   mount({ nexus }) {
 *     return persist(nexus, { key: "app-preferences", include: ["compact"] });
 *   },
 * });
 * ```
 */
export const persist: <S extends Record<string, any>, A extends Record<string, any>>(
  nexus: Nexus<S, A>,
  options: PersistOptions<S>
) => () => void = persistState;

export type { UpdateContext } from "nexus-state";
export { createApp } from "./app.js";
export { ErrorBoundary } from "./error-boundary.js";
export type { ErrorBoundaryProps } from "./error-boundary.js";
export { NexusDOMError } from "./errors.js";
export type { NexusDOMErrorCode } from "./errors.js";
export type { NexusDOMApp } from "./app.js";
export type { ListController, ListOperation } from "./list.js";
export { onCleanup } from "./owner.js";
export { component, componentScope, createActs, store } from "./store-view.js";
export type {
  DependencyActs,
  DependencyRefs,
  DependencyState,
  StoreActsContext,
  StoreDefinition,
  StoreDependencyScope,
  StoreOptions,
  RefValue,
  StoreRefs,
  StoreSetupContext,
  ViewScope,
  WorkspaceScope,
  WorkspaceViewFactory,
  WritableBoundState,
  WritableLiveValue,
} from "./store-view.js";
export type {
  CommitEvent,
  Component,
  ErrorBoundaryFallback,
  LiveItem,
  LiveRowContext,
  LiveValue,
  Renderable,
  RenderRoot,
  RendererOptions,
  Select,
  VNode,
} from "./types.js";

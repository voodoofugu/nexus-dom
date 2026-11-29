export const LIVE_VALUE: unique symbol = Symbol.for(
  "nexus-dom.live-value",
) as typeof LIVE_VALUE;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***EqualityFn***:
 * compares two derived values to decide whether subscribers need an update.
 */
export type EqualityFn<T> = (previous: T, next: T) => boolean;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***LiveListener***:
 * receives a new live value and its optional update context.
 */
export type LiveListener<T, C = unknown> = (value: T, context?: C) => void;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***LiveValue***:
 * exposes a reactive value for JSX text, properties and structural regions.
 * @description
 * Use `get()` for the current value and `map()` for a derived binding.
 * Use `if()` for a condition, `branch()` for a value-dependent branch
 * and `each()` for a keyed array region.
 * @example
 * ```tsx
 * <span>{$.count.map((count) => count.toLocaleString())}</span>
 * ```
 */
export interface LiveValue<T, C = unknown> {
  readonly [LIVE_VALUE]: true;
  get(): T;
  subscribe(listener: LiveListener<T, C>): () => void;
  map<U>(project: (value: T) => U, isEqual?: EqualityFn<U>): LiveValue<U, C>;
  /**---
   * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
   * ### ***if***:
   * retains the active branch while the source truthiness stays the same.
   * @param truthy content to mount for a truthy value.
   * @param fallback optional content to mount for a falsy value.
   * @returns a renderable dynamic region.
   * @example
   * ```tsx
   * {$.authorized.if(<Profile />, <Login />)}
   * ```
   */
  if(truthy: Renderable, fallback?: Renderable): DynamicVNode;
  /**---
   * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
   * ### ***branch***:
   * builds a local JSX branch from a live value.
   * @param project receives the current value and returns JSX.
   * @param options a key selector. An equal key retains the current branch
   * and skips `project`.
   * @returns a renderable dynamic region.
   */
  branch(
    project: (value: T) => Renderable,
    options?: { key?: (value: T) => unknown },
  ): DynamicVNode;
  /**---
   * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
   * ### ***each***:
   * renders a live array as individually owned rows.
   * @param project receives the live item and a row context with a generated `id`.
   * @description Unique item `id` fields identify rows across array updates.
   * @example
   * ```tsx
   * {$.tasks.each((task) => <li>{task.title}</li>)}
   * ```
   */
  each<Item>(
    this: LiveValue<readonly Item[], C>,
    project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
  ): KeyedVNode;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***LiveItem***:
 * exposes an item and its live fields inside a keyed row.
 * @description
 * Use `$field(key)` when a field name overlaps a live-value method.
 * @example
 * ```tsx
 * {$.tasks.each((task) => <li>{task.title}</li>)}
 * ```
 */
export type LiveItem<T, C = unknown> = LiveValue<T, C> & {
  $field<K extends keyof T>(key: K): LiveValue<T[K], C>;
} & (T extends object
    ? {
        readonly [K in Exclude<
          keyof T,
          keyof LiveValue<T, C> | "$field"
        >]: LiveValue<T[K], C>;
      }
    : Record<never, never>);

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***LiveRowContext***:
 * provides the generated DOM ID of an `.each()` row.
 */
export interface LiveRowContext {
  /** Stable for this row, generated on first access. */
  readonly id: string;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***NexusSource***:
 * defines the store methods a Nexus DOM binding uses for reads and subscriptions.
 */
export interface NexusSource<S extends object, C = unknown> {
  get(): S;
  subscribe(
    listener: (state: S, context?: C) => void,
    dependencies: ["*"] | (keyof S)[],
  ): () => void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***BoundState***:
 * exposes stable live bindings for store fields.
 */
export type BoundState<S extends object, C = unknown> = {
  readonly [K in keyof S]: LiveValue<S[K], C>;
};

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***Select***:
 * derives a live binding from the store fields read by a callback.
 * @description
 * The callback may run more than once while mounting. Keep it free of side effects.
 * @example
 * ```tsx
 * <output>{select(({ price, quantity }) => price * quantity)}</output>
 * ```
 */
export interface Select<S, C = unknown> {
  /** Uses `Object.is` to compare derived values by default. */
  <R>(project: (state: S) => R, isEqual?: EqualityFn<R>): LiveValue<R, C>;
}

export interface ElementVNode {
  readonly kind: "element";
  readonly type: string;
  readonly props: Record<string, unknown>;
  readonly key?: PropertyKey;
}

export interface ComponentVNode {
  readonly kind: "component";
  readonly type: Component<any>;
  readonly props: Record<string, unknown>;
  readonly key?: PropertyKey;
}

export interface FragmentVNode {
  readonly kind: "fragment";
  readonly props: Record<string, unknown>;
  readonly key?: PropertyKey;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***DynamicVNode***:
 * describes a live branch returned by `LiveValue.if` or `LiveValue.branch`.
 */
export interface DynamicVNode {
  readonly kind: "dynamic";
  readonly source: LiveValue<unknown, unknown>;
  readonly project: (value: unknown) => Renderable;
  readonly key?: (value: unknown) => unknown;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***TrackedViewVNode***:
 * describes a branch rendered from tracked store reads.
 */
export interface TrackedViewVNode {
  readonly kind: "tracked-view";
  readonly source: NexusSource<Record<string, unknown>, unknown>;
  readonly project: (state: Record<string, unknown>) => Renderable;
  readonly track?: () => { value: Renderable; dependencies: string[] };
  readonly mountStores?: () => void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***StoreViewVNode***:
 * describes a component awaiting resolution of its declared stores.
 */
export interface StoreViewVNode {
  readonly kind: "store-view";
  readonly dependencies: readonly unknown[];
  readonly registry?: ReadonlyMap<string, readonly unknown[]>;
  readonly input: Record<string, unknown>;
  readonly render: (
    scope: unknown,
    input: Record<string, unknown>,
  ) => Renderable;
  readonly getId: () => string;
}

export interface StoreViewResolver {
  resolve(vnode: StoreViewVNode): TrackedViewVNode;
  restore?(snapshots: readonly StoreSnapshot[]): void;
  completeRestore?(): void;
  dispose(): void;
}

export interface StoreSnapshot {
  readonly keys: readonly string[];
  readonly state: Record<string, unknown>;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***KeyedVNode***:
 * describes a keyed collection returned by `LiveValue.each`.
 */
export interface KeyedVNode {
  readonly kind: "keyed";
  readonly source: LiveValue<readonly unknown[], unknown>;
  readonly stateKey?: PropertyKey;
  readonly project: (
    item: LiveItem<unknown, unknown>,
    row: LiveRowContext,
  ) => Renderable;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ErrorBoundaryFallback***:
 * supplies recovery JSX or a callback that receives the render error and reset function.
 */
export type ErrorBoundaryFallback =
  | Renderable
  | ((error: unknown, reset: () => void) => Renderable);

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ErrorBoundaryVNode***:
 * describes the region managed by an error boundary.
 */
export interface ErrorBoundaryVNode {
  readonly kind: "error-boundary";
  readonly fallback: ErrorBoundaryFallback;
  readonly children?: Renderable;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***VNode***:
 * describes a JSX element, component or renderer-owned region.
 */
export type VNode =
  | ElementVNode
  | ComponentVNode
  | FragmentVNode
  | DynamicVNode
  | TrackedViewVNode
  | StoreViewVNode
  | ErrorBoundaryVNode
  | KeyedVNode;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***Renderable***:
 * represents content that can be mounted or serialized by Nexus DOM.
 */
export type Renderable =
  | VNode
  | LiveValue<unknown, unknown>
  | string
  | number
  | bigint
  | boolean
  | null
  | undefined
  | readonly Renderable[];

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***Component***:
 * accepts JSX props and returns renderable content.
 */
export type Component<P extends object = Record<string, unknown>> = (
  props: P & { children?: Renderable },
) => Renderable;

export const FRAGMENT: unique symbol = Symbol.for(
  "nexus-dom.fragment",
) as typeof FRAGMENT;

export type FragmentType = typeof FRAGMENT;

export type JSXType = string | FragmentType | Component<any>;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***CommitEvent***:
 * reports how many jobs a render batch applied and their update contexts.
 */
export interface CommitEvent<C = unknown> {
  updates: number;
  contexts: readonly C[];
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***RendererOptions***:
 * configures update scheduling, diagnostics and component IDs.
 * @example
 * ```tsx
 * app.render(<App />, "#app", {
 *   schedule: "animationFrame",
 *   onCommit: ({ contexts }) => recordUpdates(contexts),
 * });
 * ```
 */
export interface RendererOptions<C = unknown> {
  /** Microtask batches by default; animationFrame aligns visual work to paint. */
  schedule?: "microtask" | "animationFrame" | "manual";
  onCommit?: (event: CommitEvent<C>) => void;
  /** Reports errors from scheduled rendering that reach the root. */
  onError?: (error: unknown) => void;
  /** Prefix for mounted roots. Hydration reuses the prefix in the server HTML. */
  idPrefix?: string;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***MountedRoot***:
 * provides the disposal handle for one mounted or hydrated root.
 */
export interface MountedRoot {
  dispose(): void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***RenderRoot***:
 * provides disposal and immediate flushing for a root returned by `render` or `hydrate`.
 */
export interface RenderRoot extends MountedRoot {
  /** Immediately applies queued updates. Primarily useful for tests and tools. */
  flush(): void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***DOMRenderer***:
 * provides mount, hydration and a shared flush function for an independent renderer.
 */
export interface DOMRenderer<C = unknown> {
  mount(view: Renderable, container: ParentNode): MountedRoot;
  hydrate(view: Renderable, container: ParentNode): MountedRoot;
  flush(): void;
}

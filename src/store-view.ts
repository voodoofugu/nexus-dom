import {
  createNexus,
  type Getter,
  type Nexus,
  type SetContext,
  type Setter,
  type UpdateContext,
} from "nexus-state";
import { nexusDOMError } from "./errors.js";
import { runDisposal, throwAfterDisposal } from "./disposal.js";
import {
  bind,
  createTrackedSelector,
  RENDER_SUBSCRIBE,
  subscribeForRender,
  type RenderSubscription,
} from "./live.js";
import { LIVE_VALUE, type LiveValue } from "./types.js";
import { createListHelpers, type ListHelpers } from "./list.js";
import { captureOwnerId } from "./owner.js";
import { trackSelector } from "./tracking.js";
import type {
  NexusSource,
  Renderable,
  Select,
  StoreViewResolver,
  StoreSnapshot,
  StoreViewVNode,
  TrackedViewVNode,
  VNode,
} from "./types.js";

type RecordAny = Record<string, any>;
type ReadonlyState<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends ReadonlyMap<infer Key, infer Value>
    ? ReadonlyMap<ReadonlyState<Key>, ReadonlyState<Value>>
    : T extends ReadonlySet<infer Item>
      ? ReadonlySet<ReadonlyState<Item>>
      : { readonly [K in keyof T]: ReadonlyState<T[K]> };

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***RefValue***:
 * a mutable `current` cell for a DOM node or another runtime value.
 */
export interface RefValue<T> {
  current: T;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreRefs***:
 * non-reactive runtime cells keyed by the names supplied in `refs`.
 */
export type StoreRefs<R extends RecordAny> = {
  readonly [K in keyof R]: RefValue<R[K]>;
};

type EmptyRecord = {};
const STORE_OPTIONS = Symbol("nexus-dom.store-options");
declare const STORE_TYPES: unique symbol;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreActsContext***:
 * provides state operations, refs, list helpers and declared dependencies to a store action factory.
 */
export interface StoreActsContext<
  S extends RecordAny,
  R extends RecordAny = EmptyRecord,
  D extends readonly AnyStore[] = readonly [],
> {
  readonly get: Getter<S>;
  readonly set: Setter<S>;
  readonly reset: (...keys: (keyof S)[]) => void;
  readonly refs: StoreRefs<R>;
  readonly list: ListHelpers<S>["list"];
  readonly dependencies: StoreDependencyScope<D>;
}

declare const ACTS_TYPES: unique symbol;
type StoreActsPart<
  S extends RecordAny,
  A extends RecordAny,
  R extends RecordAny,
  D extends readonly AnyStore[],
> = ((this: A, context: StoreActsContext<S, R, D>) => Partial<A>) & {
  readonly [ACTS_TYPES]: A;
};

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***createActs***:
 * defines a typed action slice for a store.
 * @description
 * Action methods can call other actions through `this`. Include all actions
 * declared by `A` across the slices. Each action name must be unique.
 * @param create receives the same context as an inline `store({ acts })` factory.
 * @returns a slice to pass in `acts: slice` or combine in `acts: [sliceA, sliceB]`.
 * @example
 * ```ts
 * type State = { count: number };
 * type Actions = { increment(): void };
 * const counterActs = createActs<State, Actions>(({ get, set }) => ({
 *   increment() {
 *     set({ count: get("count") + 1 });
 *   },
 * }));
 * const counter = store({ state: { count: 0 }, acts: [counterActs] });
 * ```
 */
export function createActs<
  S extends RecordAny,
  A extends RecordAny,
  R extends RecordAny = EmptyRecord,
  const D extends readonly AnyStore[] = readonly [],
>(
  create: (this: A, context: StoreActsContext<S, R, D>) => Partial<A> & ThisType<A>
): StoreActsPart<S, A, R, D> {
  return create as StoreActsPart<S, A, R, D>;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreOptions***:
 * defines the initial data, commands, refs and client lifecycle of a lazy store.
 */
export interface StoreOptions<
  S extends RecordAny,
  A extends RecordAny,
  R extends RecordAny,
  D extends readonly AnyStore[] = readonly [],
> {
  /** Initial state for each app that resolves this store. */
  state: S;
  /** Initial values for mutable, non-reactive `{ current }` cells. */
  refs?: R;
  /** Inline action factory, one `createActs` slice, or an array of slices. */
  acts?: ((context: StoreActsContext<S, R, D>) => A) |
    StoreActsPart<S, A, R, D> | readonly StoreActsPart<S, A, R, D>[];
  /** Prepares the first client render and may return app-scoped cleanup. */
  setup?: (
    context: StoreSetupContext<S, A, R, D>
  ) => void | (() => void);
  /**
   * Connects client resources when the first consuming view mounts.
   * Hydration validates the server snapshot before running this callback.
   * Return a cleanup function or register one with `onCleanup`.
   * @example
   * ```ts
   * mount({ nexus }) {
   *   return persist(nexus, { key: "preferences", include: ["compact"] });
   * }
   * ```
   */
  mount?: (
    context: NoInfer<StoreSetupContext<S, A, R, D>>
  ) => void | (() => void);
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreDefinition***:
 * describes a lazy store that can be shared by components in an app.
 */
export interface StoreDefinition<
  S extends RecordAny,
  A extends RecordAny = EmptyRecord,
  R extends RecordAny = EmptyRecord,
  D extends readonly AnyStore[] = readonly [],
> {
  readonly [STORE_OPTIONS]: StoreOptions<any, any, any, any>;
  readonly dependencies: D;
  readonly [STORE_TYPES]: {
    readonly state: S;
    readonly acts: A;
    readonly refs: R;
  };
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***store***:
 * declares a lazy store shared by components in one application.
 * @description
 * Each app resolves the descriptor once on first use and disposes its
 * client resources with the app.
 * @param options initial state, actions, refs and lifecycle callbacks.
 * @param dependencies optional stores available in actions and lifecycle callbacks.
 * @returns the descriptor to pass to components or other stores.
 * @example
 * ```ts
 * const preferences = store({ state: { compact: false } });
 * ```
 */
export function store<
  S extends RecordAny,
  R extends RecordAny = EmptyRecord,
  A extends RecordAny = EmptyRecord,
  const D extends readonly AnyStore[] = readonly [],
>(
  options: Omit<StoreOptions<S, A, R, D>, "acts"> & {
    acts: StoreActsPart<S, A, R, D> | readonly StoreActsPart<S, A, R, D>[];
  },
  dependencies?: D & ValidDependencies<D>
): StoreDefinition<S, A, R, D>;
/** Declares a lazy store with optional inline actions. */
export function store<
  S extends RecordAny,
  R extends RecordAny = EmptyRecord,
  A extends RecordAny = EmptyRecord,
  const D extends readonly AnyStore[] = readonly [],
>(
  options: Omit<StoreOptions<S, A, R, D>, "acts"> & {
    acts?: (context: StoreActsContext<S, R, D>) => A;
  },
  dependencies?: D & ValidDependencies<D>
): StoreDefinition<S, A, R, D>;
export function store<
  S extends RecordAny,
  R extends RecordAny = EmptyRecord,
  A extends RecordAny = EmptyRecord,
  const D extends readonly AnyStore[] = readonly [],
>(
  options: StoreOptions<S, A, R, D>,
  dependencies?: D & ValidDependencies<D>
): StoreDefinition<S, A, R, D>;
export function store<
  S extends RecordAny,
  R extends RecordAny,
  A extends RecordAny,
  const D extends readonly AnyStore[],
>(
  options: StoreOptions<S, A, R, D>,
  dependencies: D & ValidDependencies<D> = [] as unknown as D &
    ValidDependencies<D>
): StoreDefinition<S, A, R, D> {
  return { [STORE_OPTIONS]: options, dependencies } as unknown as StoreDefinition<S, A, R, D>;
}

type AnyStore = StoreDefinition<RecordAny, RecordAny, RecordAny, any>;
type StoreState<T> = T extends StoreDefinition<infer S, any, any, any> ? S : never;
type StoreActs<T> = T extends StoreDefinition<any, infer A, any, any> ? A : never;
type StoreRefValues<T> = T extends StoreDefinition<any, any, infer R, any> ? R : never;
type UnionToIntersection<U> = (
  U extends unknown ? (value: U) => void : never
) extends (value: infer I) => void
  ? I
  : never;
type MergeStores<D extends readonly AnyStore[], Values> = D[number] extends never
  ? EmptyRecord
  : UnionToIntersection<Values>;
type EnsureRecord<T> = T extends RecordAny ? T : never;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***DependencyState***:
 * combines the state fields of a flat store dependency list.
 */
export type DependencyState<D extends readonly AnyStore[]> = EnsureRecord<
  MergeStores<D, StoreState<D[number]>>
>;
/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***DependencyActs***:
 * combines the named actions of a flat store dependency list.
 */
export type DependencyActs<D extends readonly AnyStore[]> = EnsureRecord<
  MergeStores<D, StoreActs<D[number]>>
>;
/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***DependencyRefs***:
 * combines the ref values of a flat store dependency list.
 */
export type DependencyRefs<D extends readonly AnyStore[]> = EnsureRecord<
  MergeStores<D, StoreRefValues<D[number]>>
>;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***WritableLiveValue***:
 * binds a store field and allows writing it through `set`.
 * @example
 * ```tsx
 * <button onClick={() => $.count.set((count) => count + 1)}>{$.count}</button>
 * ```
 */
export interface WritableLiveValue<T, C = unknown> extends LiveValue<T, C> {
  /**
   * Writes a value or applies an updater to the current value.
   * Return function values from an updater, as in `set(() => callback)`.
   */
  set(value: T | ((current: T) => T), context?: SetContext): void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***WritableBoundState***:
 * exposes writable bindings for store fields.
 */
export type WritableBoundState<S extends RecordAny, C = unknown> = {
  readonly [K in keyof S]: WritableLiveValue<S[K], C>;
};

type Conflicts<
  D extends readonly AnyStore[],
  Domain extends "state" | "acts" | "refs",
  Seen extends PropertyKey = never,
> = D extends readonly [
  infer Head extends AnyStore,
  ...infer Tail extends readonly AnyStore[],
]
  ? Extract<
        keyof (Domain extends "state"
          ? StoreState<Head>
          : Domain extends "acts"
            ? StoreActs<Head>
            : StoreRefValues<Head>),
        Seen
      > |
      Conflicts<
        Tail,
        Domain,
        | Seen
        | keyof (Domain extends "state"
            ? StoreState<Head>
            : Domain extends "acts"
              ? StoreActs<Head>
              : StoreRefValues<Head>)
      >
  : never;

type StoreConflicts<D extends readonly AnyStore[]> = {
  state: Conflicts<D, "state">;
  acts: Conflicts<D, "acts">;
  refs: Conflicts<D, "refs">;
};
type ConflictDomains<D extends readonly AnyStore[]> = {
  [K in keyof StoreConflicts<D>]: StoreConflicts<D>[K] extends never
    ? never
    : K;
}[keyof StoreConflicts<D>];
type ValidDependencies<D extends readonly AnyStore[]> =
  ConflictDomains<D> extends never
    ? unknown
    : {
        readonly "nexus-dom: conflicting store dependencies": StoreConflicts<D>;
      };

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***ViewScope***:
 * passes tracked state, bindings, actions, refs and a stable ID to a component with flat dependencies.
 */
export interface ViewScope<D extends readonly AnyStore[]> {
  /** A stable DOM ID for this component instance, generated on first access. */
  readonly id: string;
  /** Readonly store values. Render reads track top-level fields. Later reads get the current value. */
  readonly state: ReadonlyState<DependencyState<D>>;
  /** Writable live values for direct DOM bindings and small local writes. */
  readonly $: WritableBoundState<DependencyState<D>, UpdateContext>;
  /** Derives a live binding from the fields read by the callback. */
  readonly select: Select<ReadonlyState<DependencyState<D>>, UpdateContext>;
  /** Named commands from the declared stores. */
  readonly acts: DependencyActs<D>;
  /** Shared, non-reactive runtime cells from the declared stores. */
  readonly refs: StoreRefs<DependencyRefs<D>>;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreDependencyScope***:
 * exposes the stores declared as dependencies of another store.
 */
export interface StoreDependencyScope<D extends readonly AnyStore[]> {
  readonly get: Getter<DependencyState<D>>;
  readonly $: WritableBoundState<DependencyState<D>, UpdateContext>;
  readonly select: Select<ReadonlyState<DependencyState<D>>, UpdateContext>;
  readonly acts: DependencyActs<D>;
  readonly refs: StoreRefs<DependencyRefs<D>>;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***StoreSetupContext***:
 * provides the resolved store and its resources to `setup` and `mount`.
 */
export interface StoreSetupContext<
  S extends RecordAny,
  A extends RecordAny,
  R extends RecordAny,
  D extends readonly AnyStore[],
> {
  readonly nexus: Nexus<S, A>;
  readonly $: WritableBoundState<S, UpdateContext>;
  readonly select: Select<ReadonlyState<S>, UpdateContext>;
  readonly acts: A;
  readonly refs: StoreRefs<R>;
  readonly dependencies: StoreDependencyScope<D>;
  onCleanup(cleanup: () => void): () => void;
}

type ViewComponent<Input extends object = EmptyRecord> = (
  input: Input & { children?: Renderable }
) => VNode | null;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***component***:
 * defines a JSX component with named store dependencies.
 * @param render callback that receives the store scope and JSX props.
 * @param dependencies store descriptors keyed by namespace.
 * @returns a component that tracks plain state reads.
 * @example
 * ```tsx
 * const Title = component(
 *   ({ state }, { prefix }: { prefix: string }) => <h1>{prefix}{state.page.title}</h1>,
 *   { page: pageStore }
 * );
 * // <Title prefix="Editing: " />
 * ```
 */
export function component<
  const R extends StoreRegistry,
  Input extends object = EmptyRecord,
>(
  render: (scope: WorkspaceScope<R>, input: Input) => Renderable,
  dependencies: R & ValidNamespaceNames<R>
): ViewComponent<Input>;
/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***component***:
 * defines a JSX component with a flat store scope.
 * @param render callback that receives the store scope and JSX props.
 * @param dependencies optional store descriptors. Each exposed field name must be unique.
 * @returns a component that tracks plain state reads.
 * @example
 * ```tsx
 * const Count = component(({ state }) => <p>{state.count}</p>, [counter]);
 * ```
 */
export function component<
  const D extends readonly AnyStore[] = readonly [],
  Input extends object = EmptyRecord,
>(
  render: (scope: ViewScope<D>, input: Input) => Renderable,
  dependencies?: D & ValidDependencies<D>
): ViewComponent<Input>;
export function component<Input extends object>(
  render: (...args: never[]) => Renderable,
  dependencies: readonly AnyStore[] | StoreRegistry = []
): ViewComponent<Input> {
  const flat = Array.isArray(dependencies);
  const registry = flat ? undefined : extendRegistry(new Map(), dependencies as StoreRegistry);
  return (input) => ({
    kind: "store-view",
    dependencies: flat ? dependencies : [],
    ...(registry ? { registry } : {}),
    input,
    render: render as StoreViewVNode["render"],
    getId: captureOwnerId(),
  });
}

type StoreRegistry = Record<string, AnyStore>;
type ValidNamespaceNames<R> = Record<Extract<keyof R, "">, never>;
type WorkspaceState<R extends StoreRegistry> = {
  readonly [K in keyof R]: ReadonlyState<StoreState<R[K]>>;
};

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***WorkspaceScope***:
 * passes store namespaces and the stable component ID to a scoped component.
 */
export type WorkspaceScope<R extends StoreRegistry> = {
  /** A stable DOM ID for this component instance, generated on first access. */
  readonly id: string;
  /** Readonly store values. Render reads track namespaces. Later reads get the current value. */
  readonly state: WorkspaceState<R>;
  readonly $: {
    readonly [K in keyof R]: WritableBoundState<StoreState<R[K]>, UpdateContext>;
  };
  /** Tracks the fields read by the callback, including across named stores. */
  readonly select: Select<WorkspaceState<R>, UpdateContext>;
  readonly acts: { readonly [K in keyof R]: StoreActs<R[K]> };
  readonly refs: { readonly [K in keyof R]: StoreRefs<StoreRefValues<R[K]>> };
};

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***WorkspaceViewFactory***:
 * creates components with a shared store map and optional named local stores.
 */
export interface WorkspaceViewFactory<R extends StoreRegistry> {
  <Input extends object = EmptyRecord>(
    render: (scope: WorkspaceScope<R>, input: Input) => Renderable
  ): ViewComponent<Input>;
  <const Extra extends StoreRegistry, Input extends object = EmptyRecord>(
    render: (scope: WorkspaceScope<R & Extra>, input: Input) => Renderable,
    extra: Extra & ValidNamespaceNames<Extra> & Record<Extract<keyof Extra, keyof R>, never>
  ): ViewComponent<Input>;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***componentScope***:
 * creates a component factory with shared lazy store namespaces.
 * @param stores store descriptors keyed by namespace.
 * @returns a factory that can also accept named local stores per component.
 * @example
 * ```tsx
 * const workspaceComponent = componentScope({ preferences, issues });
 * const Title = workspaceComponent(({ state }) => (
 *   <p class={state.preferences.theme}>{state.issues.items[0]?.title}</p>
 * ));
 * ```
 */
export function componentScope<const R extends StoreRegistry>(
  stores: R & ValidNamespaceNames<R>
): WorkspaceViewFactory<R> {
  const shared = extendRegistry(new Map(), stores);
  const factory = (render: StoreViewVNode["render"], extra?: StoreRegistry): ViewComponent<object> => {
    const registry = extra ? extendRegistry(new Map(shared), extra) : shared;
    return (input) => ({
      kind: "store-view",
      dependencies: [],
      registry,
      render,
      input,
      getId: captureOwnerId(),
    });
  };
  return factory as WorkspaceViewFactory<R>;
}

function extendRegistry(registry: Map<string, AnyStore[]>, stores: StoreRegistry) {
  if (Array.isArray(stores)) {
    throw nexusDOMError("STORE_DEPENDENCY_CONFLICT", "Use an object with named store dependencies.");
  }
  for (const [name, store] of Object.entries(stores)) {
    if (name === "") {
      throw nexusDOMError("STORE_DEPENDENCY_CONFLICT", `Store namespace "${name}" is reserved.`);
    }
    if (registry.has(name)) {
      throw nexusDOMError("STORE_DEPENDENCY_CONFLICT", `Store namespace "${name}" is already defined.`);
    }
    registry.set(name, [store]);
  }
  return registry;
}

interface ResolvedStore {
  nexus: Nexus<RecordAny, RecordAny>;
  refs: StoreRefs<RecordAny>;
  mount?: () => void;
}

interface ResolvedScope {
  source: NexusSource<RecordAny, UpdateContext>;
  readField(property: string | symbol): unknown;
  $: WritableBoundState<RecordAny, UpdateContext>;
  select: Select<RecordAny, UpdateContext>;
  acts: RecordAny;
  refs: StoreRefs<RecordAny>;
  mount?: () => void;
}

const createRefs = (values: RecordAny): StoreRefs<RecordAny> =>
  Object.fromEntries(
    Object.entries(values).map(([key, current]) => [key, { current }])
  );

const createWritableBinding = (
  source: NexusSource<RecordAny, UpdateContext>,
  ownerForKey: (key: string) => ResolvedStore | undefined
): WritableBoundState<RecordAny, UpdateContext> => {
  const readonly = bind(source);
  const cache = new Map<
    PropertyKey,
    WritableLiveValue<unknown, UpdateContext> & RenderSubscription<unknown, UpdateContext>
  >();
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (typeof property !== "string") return undefined;
      let value = cache.get(property);
      if (value) return value;
      const base = readonly[property]!;
      const owner = ownerForKey(property);
      if (!owner) return base;
      value = {
        [LIVE_VALUE]: true,
        get: () => base.get(),
        subscribe: (listener) => base.subscribe(listener),
        [RENDER_SUBSCRIBE]: (listener, onError) => subscribeForRender(base, listener, onError),
        map: (project, isEqual) => base.map(project, isEqual),
        if: (truthy, fallback) => base.if(truthy, fallback),
        branch: (project, options) => base.branch(project, options),
        each: (base.each as any).bind(base),
        set(next, context = "$.set") {
          if (typeof next === "function") {
            owner.nexus.set(
              (state) => ({
                [property]: (next as (current: unknown) => unknown)(
                  state[property]
                ),
              }),
              context
            );
          } else {
            owner.nexus.set({ [property]: next }, context);
          }
        },
      };
      cache.set(property, value);
      return value;
    },
  });
};

export function createStoreViewRegistry(
  registryOptions: { runSetup?: boolean } = {}
): StoreViewResolver & { snapshots(): readonly StoreSnapshot[] } {
  const stores = new Map<AnyStore, ResolvedStore>();
  const storeOrder: ResolvedStore[] = [];
  const scopes = new WeakMap<readonly unknown[], ResolvedScope>();
  const resolving = new Set<AnyStore>();
  const cleanups: Array<() => void> = [];
  let restoreSnapshots: readonly StoreSnapshot[] | undefined;
  let restoreIndex = 0;
  let disposed = false;

  const sortedKeys = (value: RecordAny) => Object.keys(value).sort();
  const sameKeys = (left: readonly string[], right: readonly string[]) =>
    left.length === right.length &&
    left.every((key, index) => key === right[index]);

  const resolveStore = (definition: AnyStore) => {
    const existing = stores.get(definition);
    if (existing) return existing;
    if (resolving.has(definition)) {
      throw nexusDOMError(
        "STORE_DEPENDENCY_CYCLE",
        "Store dependencies contain a cycle. Move shared state into a third store or remove one dependency."
      );
    }
    resolving.add(definition);
    const options = definition[STORE_OPTIONS];
    let consumedSnapshot = false;
    try {
      const dependencyScope = resolveScope(definition.dependencies);
      const dependencies = {
        get: ((key?: string) => {
          const state = dependencyScope.source.get();
          return key === undefined ? state : state[key];
        }) as Getter<RecordAny>,
        $: dependencyScope.$,
        select: dependencyScope.select,
        acts: dependencyScope.acts,
        refs: dependencyScope.refs,
      };
      const refs = createRefs(options.refs ?? {});
      const expectedKeys = sortedKeys(options.state);
      const snapshot = restoreSnapshots?.[restoreIndex];
      let initialState = options.state;
      if (restoreSnapshots) {
        if (
          !snapshot ||
          !snapshot.state ||
          typeof snapshot.state !== "object" ||
          Array.isArray(snapshot.state) ||
          !sameKeys(expectedKeys, [...snapshot.keys].sort()) ||
          !sameKeys(expectedKeys, sortedKeys(snapshot.state))
        ) {
          throw nexusDOMError(
            "HYDRATION_STATE_INVALID",
            `Hydration snapshot ${restoreIndex} does not match store keys ${JSON.stringify(expectedKeys)}.`
          );
        }
        initialState = snapshot.state;
        restoreIndex++;
        consumedSnapshot = true;
      }
      const factories = typeof options.acts === "function" ? [options.acts] : options.acts;
      const actionNames = factories && factories.length > 1 ? new Map<string, number>() : undefined;
      let listHelpers: ListHelpers<RecordAny> | undefined;
      let nexus: Nexus<RecordAny, RecordAny>;
      nexus = factories
        ? (createNexus({
            state: initialState,
            acts: factories.map((factory, index) => function (
              this: RecordAny,
              get: Getter<RecordAny>,
              set: Setter<RecordAny>
            ) {
              listHelpers ??= createListHelpers(get, set);
              const actions = factory.call(this, {
                get,
                set,
                reset: (...keys) => nexus.reset(...(keys as string[])),
                refs,
                list: listHelpers.list,
                dependencies,
              });
              if (actionNames && actions) {
                for (const name of Object.keys(actions)) {
                  const previous = actionNames.get(name);
                  if (previous !== undefined) {
                    throw nexusDOMError(
                      "DUPLICATE_ACTION",
                      `Action "${name}" appears in slices ${previous + 1} and ${index + 1}. Give each action in store({ acts }) a unique name.`
                    );
                  }
                  actionNames.set(name, index);
                }
              }
              return actions;
            }),
          }) as Nexus<RecordAny, RecordAny>)
        : (createNexus({ state: initialState }) as Nexus<RecordAny, RecordAny>);
      const resolved: ResolvedStore = {
        nexus: nexus as Nexus<RecordAny, RecordAny>,
        refs,
      };
      stores.set(definition, resolved);
      storeOrder.push(resolved);

      if (registryOptions.runSetup !== false && (options.setup || options.mount)) {
        const ownCleanups = new Set<() => void>();
        const onCleanup = (cleanup: () => void) => {
          ownCleanups.add(cleanup);
          return () => ownCleanups.delete(cleanup);
        };
        const disposeSetup = () => {
          runDisposal((attempt) => {
            for (const cleanup of Array.from(ownCleanups).reverse()) attempt(cleanup);
            ownCleanups.clear();
          });
        };
        const context = () => ({
          nexus,
          $: createWritableBinding(nexus, () => resolved),
          select: <T>(project: (state: RecordAny) => T, isEqual?: (left: T, right: T) => boolean) =>
            createTrackedSelector(nexus, project, isEqual),
          acts: nexus.acts,
          refs,
          dependencies,
          onCleanup,
        });
        try {
          const setupCleanup = options.setup?.(context());
          if (setupCleanup) ownCleanups.add(setupCleanup);
          cleanups.push(disposeSetup);
        } catch (error) {
          stores.delete(definition);
          if (storeOrder.at(-1) === resolved) storeOrder.pop();
          throwAfterDisposal(error, disposeSetup);
        }
        let mount = options.mount;
        if (mount || dependencyScope.mount) {
          resolved.mount = () => {
            if (disposed) return;
            dependencyScope.mount?.();
            if (disposed) return;
            const connect = mount;
            mount = undefined;
            if (!connect) return;
            const mountCleanups = new Set<() => void>();
            const disposeMount = () => {
              runDisposal((attempt) => {
                for (const stop of Array.from(mountCleanups).reverse()) attempt(stop);
                mountCleanups.clear();
              });
            };
            try {
              const cleanup = connect({
                ...context(),
                onCleanup(cleanup) {
                  mountCleanups.add(cleanup);
                  return () => mountCleanups.delete(cleanup);
                },
              });
              if (cleanup) mountCleanups.add(cleanup);
            } catch (error) {
              throwAfterDisposal(error, disposeMount);
            }
            if (disposed) disposeMount();
            else ownCleanups.add(disposeMount);
          };
        }
      } else if (dependencyScope.mount) {
        resolved.mount = dependencyScope.mount;
      }
      return resolved;
    } catch (error) {
      if (consumedSnapshot) restoreIndex--;
      throw error;
    } finally {
      resolving.delete(definition);
    }
  };

  const mergeDomain = (
    target: RecordAny,
    values: RecordAny,
    domain: "state" | "acts" | "refs"
  ) => {
    for (const [key, value] of Object.entries(values)) {
      if (Object.prototype.hasOwnProperty.call(target, key)) {
        throw nexusDOMError(
          "STORE_DEPENDENCY_CONFLICT",
          `Store dependencies define the same ${domain} key "${key}".`
        );
      }
      target[key] = value;
    }
  };

  const resolveScope = (dependencies: readonly unknown[]) => {
    const existing = scopes.get(dependencies);
    if (existing) return existing;
    const resolved = dependencies.map((dependency) =>
      resolveStore(dependency as AnyStore)
    );
    const acts: RecordAny = {};
    const refs = {} as StoreRefs<RecordAny>;
    const stateKeys = new Map<ResolvedStore, Set<string>>();
    const stateOwners = new Map<string, ResolvedStore>();
    for (const item of resolved) {
      const state = item.nexus.get();
      stateKeys.set(item, new Set(Object.keys(state)));
      for (const key of Object.keys(state)) {
        if (stateOwners.has(key)) {
          throw nexusDOMError(
            "STORE_DEPENDENCY_CONFLICT",
            `Store dependencies define the same state key "${key}".`
          );
        }
        stateOwners.set(key, item);
      }
      mergeDomain(acts, item.nexus.acts, "acts");
      mergeDomain(refs, item.refs, "refs");
    }
    const source: NexusSource<RecordAny, UpdateContext> = {
      get() {
        const state: RecordAny = {};
        for (const item of resolved) mergeDomain(state, item.nexus.get(), "state");
        return state;
      },
      subscribe(listener, dependenciesToWatch) {
        const unsubscribes = resolved.flatMap((item) => {
          const ownKeys = stateKeys.get(item)!;
          const keys =
            dependenciesToWatch[0] === "*"
              ? (["*"] as ["*"])
              : dependenciesToWatch.filter((key) => ownKeys.has(String(key)));
          if (keys.length === 0) return [];
          return [
            item.nexus.subscribe(
              (_state, context) => listener(source.get(), context),
              keys as ["*"] | string[]
            ),
          ];
        });
        return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
      },
    };
    // Validate state conflicts once, before any view project executes.
    source.get();
    const mounts = resolved.flatMap((item) => item.mount ? [item.mount] : []);
    const scope: ResolvedScope = {
      source,
      readField(property) {
        return typeof property === "string" ? stateOwners.get(property)?.nexus.get(property) : undefined;
      },
      $: createWritableBinding(source, (key) => stateOwners.get(key)),
      select: (project, isEqual) => createTrackedSelector(source, project, isEqual),
      acts,
      refs,
    };
    if (mounts.length) scope.mount = () => mounts.forEach((mount) => mount());
    scopes.set(dependencies, scope);
    return scope;
  };

  const resolveWorkspace = (
    vnode: StoreViewVNode,
    registry: NonNullable<StoreViewVNode["registry"]>
  ): TrackedViewVNode => {
    const scopes = new Map<string, ResolvedScope>();
    let mounted = false;
    const read = (name: string) => {
      let scope = scopes.get(name);
      if (scope) return scope;
      if (disposed) {
        throw nexusDOMError("APP_DISPOSED", "Cannot resolve a store after app disposal.");
      }
      scope = resolveScope(registry.get(name)!);
      scopes.set(name, scope);
      if (mounted) scope.mount?.();
      return scope;
    };
    const namespace = (get: (name: string) => unknown, target = Object.create(null)): RecordAny =>
      new Proxy(target, {
        get(_target, name) {
          if (typeof name === "string" && registry.has(name)) return get(name);
          return Reflect.get(_target, name);
        },
        has: (_target, name) =>
          (typeof name === "string" && registry.has(name)) || Reflect.has(_target, name),
        ownKeys: (_target) => [...registry.keys(), ...Reflect.ownKeys(_target)],
        getOwnPropertyDescriptor(_target, name) {
          if (typeof name === "string" && registry.has(name)) {
            return { enumerable: true, configurable: true, get: () => get(name) };
          }
          return Reflect.getOwnPropertyDescriptor(_target, name);
        },
      });
    const snapshot = (
      readState: (name: string) => RecordAny = (name) => read(name).source.get(),
      isRendering?: () => boolean
    ) => {
      let values: Map<string, RecordAny> | undefined;
      return namespace((name) => {
        if (isRendering && !isRendering()) return read(name).source.get();
        let value = values?.get(name);
        if (!value) {
          value = readState(name);
          (values ??= new Map()).set(name, value);
        }
        return value;
      });
    };
    const track = <R>(select: (state: RecordAny) => R) => {
      let used: Set<string> | undefined = new Set();
      try {
        const value = select(snapshot((name) => {
          used?.add(name);
          return read(name).source.get();
        }, () => used !== undefined));
        return { value, dependencies: [...used] };
      } finally {
        used = undefined;
      }
    };
    const source: NexusSource<RecordAny, UpdateContext> = {
      get: () => snapshot(),
      subscribe(listener, names) {
        const stop = names.map((name) =>
          read(name).source.subscribe((_state, context) => listener(snapshot(), context), ["*"])
        );
        return () => stop.forEach((unsubscribe) => unsubscribe());
      },
    };
    const trackFields = <R>(select: (state: RecordAny) => R) => {
      const stores = new Map<string, Set<string> | null>();
      const value = select(snapshot((name) => {
        const keys = new Set<string>();
        stores.set(name, keys);
        const record = (key: PropertyKey) => {
          if (typeof key === "string") keys.add(key);
          else stores.set(name, null);
        };
        return new Proxy(read(name).source.get(), {
          get(target, key, receiver) {
            record(key);
            return Reflect.get(target, key, receiver);
          },
          has(target, key) {
            record(key);
            return Reflect.has(target, key);
          },
          getOwnPropertyDescriptor(target, key) {
            record(key);
            return Reflect.getOwnPropertyDescriptor(target, key);
          },
          ownKeys(target) {
            stores.set(name, null);
            return Reflect.ownKeys(target);
          },
        });
      }));
      const dependencies: string[] = [];
      for (const [name, keys] of stores) {
        if (!keys?.size) dependencies.push(JSON.stringify([name, null]));
        else for (const key of keys) dependencies.push(JSON.stringify([name, key]));
      }
      return { value, dependencies };
    };
    const fieldSource: NexusSource<RecordAny, UpdateContext> = {
      get: source.get,
      subscribe(listener, dependencies) {
        const byStore = new Map<string, string[]>();
        for (const dependency of dependencies) {
          const [name, key] = JSON.parse(dependency) as [string, string | null];
          let keys = byStore.get(name);
          if (!keys) byStore.set(name, (keys = []));
          keys.push(key ?? "*");
        }
        const stop = Array.from(byStore, ([name, keys]) =>
          read(name).source.subscribe((_state, context) => listener(snapshot(), context), keys)
        );
        return () => stop.forEach((unsubscribe) => unsubscribe());
      },
    };
    const $ = namespace((name) => read(name).$);
    const select: Select<RecordAny, UpdateContext> = (project, isEqual) =>
      createTrackedSelector(fieldSource, project, isEqual, () => trackFields(project));
    const acts = namespace((name) => read(name).acts);
    const refs = namespace((name) => read(name).refs);
    const project = (state: RecordAny) =>
      vnode.render(
        {
          get id() {
            return vnode.getId();
          },
          state,
          $,
          select,
          acts,
          refs,
        },
        vnode.input
      );
    return {
      kind: "tracked-view",
      source,
      project,
      track: () => track(project),
      mountStores() {
        mounted = true;
        for (const scope of scopes.values()) scope.mount?.();
      },
    };
  };

  return {
    restore(snapshots) {
      if (stores.size > 0) {
        throw nexusDOMError(
          "HYDRATION_STATE_LATE",
          "Hydration state must be restored before the first lazy store is resolved."
        );
      }
      restoreSnapshots = snapshots;
      restoreIndex = 0;
    },
    completeRestore() {
      if (restoreSnapshots && restoreIndex !== restoreSnapshots.length) {
        throw nexusDOMError(
          "HYDRATION_STATE_INVALID",
          `Hydration provided ${restoreSnapshots.length} store snapshots, but the view resolved ${restoreIndex}.`
        );
      }
      restoreSnapshots = undefined;
    },
    snapshots() {
      return storeOrder.map(({ nexus }) => {
        const state = nexus.get();
        return { keys: sortedKeys(state), state };
      });
    },
    resolve(vnode): TrackedViewVNode {
      if (vnode.registry) return resolveWorkspace(vnode, vnode.registry);
      const scope = resolveScope(vnode.dependencies);
      const project = (state: RecordAny) =>
        vnode.render(
          {
            get id() {
              return vnode.getId();
            },
            state,
            $: scope.$,
            select: scope.select,
            acts: scope.acts,
            refs: scope.refs,
          },
          vnode.input
        );
      return {
        kind: "tracked-view",
        source: scope.source,
        ...(scope.mount ? { mountStores: scope.mount } : {}),
        project,
        track: () => trackSelector(scope.source.get(), project, scope.readField),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      runDisposal((attempt) => {
        for (let index = cleanups.length - 1; index >= 0; index--) attempt(cleanups[index]!);
        cleanups.length = 0;
        stores.clear();
        storeOrder.length = 0;
      });
    },
  };
}

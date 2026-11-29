import type { Owner } from "./owner.js";
import type { Nexus, UpdateContext } from "nexus-state";
import {
  LIVE_VALUE,
  type BoundState,
  type DynamicVNode,
  type EqualityFn,
  type LiveListener,
  type LiveItem,
  type LiveRowContext,
  type LiveValue,
  type KeyedVNode,
  type NexusSource,
  type Renderable,
} from "./types.js";
import { sameDependencies, trackSelector } from "./tracking.js";

const sameValue: EqualityFn<unknown> = Object.is;
const bindingCache = new WeakMap<object, object>();
const sourceKeys = new WeakMap<object, PropertyKey>();
const selectorSources = new WeakMap<object, object>();

export function sameListSource(previous: KeyedVNode["source"], next: KeyedVNode["source"]) {
  if (previous === next) return true;
  const source = selectorSources.get(previous);
  return source !== undefined && source === selectorSources.get(next);
}

export const RENDER_SUBSCRIBE = Symbol("nexus-dom.render-subscribe");
type LiveError<C> = (error: unknown, context?: C) => void;
export type RenderSubscription<T, C> = {
  [RENDER_SUBSCRIBE]?: (listener: LiveListener<T, C>, onError?: LiveError<C>) => () => void;
};

export function supportsRenderErrors<T, C>(
  source: LiveValue<T, C>
): source is LiveValue<T, C> & RenderSubscription<T, C> {
  return RENDER_SUBSCRIBE in source;
}

export function subscribeForRender<T, C>(
  source: LiveValue<T, C> & RenderSubscription<T, C>,
  listener: LiveListener<T, C>,
  onError?: LiveError<C>
) {
  const subscribe = source[RENDER_SUBSCRIBE];
  return typeof subscribe === "function"
    ? subscribe.call(source, listener, onError)
    : source.subscribe(listener);
}

function trackLiveUpdates<T, C, Input>(
  current: T,
  project: (input: Input) => T,
  isEqual: EqualityFn<T>,
  listener: LiveListener<T, C>,
  onError?: LiveError<C>
) {
  let failed = false;
  const fail = (error: unknown, context?: C) => {
    if (!onError) throw error;
    failed = true;
    onError(error, context);
  };
  return {
    fail,
    update(input: Input, context?: C) {
      let next: T;
      try {
        next = project(input);
        if (!failed && isEqual(current, next)) return;
      } catch (error) {
        fail(error, context);
        return;
      }
      failed = false;
      current = next;
      listener(next, context);
    },
  };
}

function conditionalLive<T, C>(
  source: LiveValue<T, C>,
  truthy: Renderable,
  fallback?: Renderable
): DynamicVNode {
  return mapLive(source, Boolean).branch((visible) => visible ? truthy : fallback);
}

class MappedLiveValue<T, U, C> implements LiveValue<U, C> {
  readonly [LIVE_VALUE] = true as const;

  constructor(
    private readonly source: LiveValue<T, C>,
    private readonly project: (value: T) => U,
    private readonly isEqual: EqualityFn<U>
  ) {}

  get() {
    return this.project(this.source.get());
  }

  subscribe(listener: LiveListener<U, C>) {
    return this[RENDER_SUBSCRIBE](listener);
  }

  [RENDER_SUBSCRIBE](listener: LiveListener<U, C>, onError?: LiveError<C>) {
    const initial = this.project(this.source.get());
    const { update, fail } = trackLiveUpdates(initial, this.project, this.isEqual, listener, onError);
    return subscribeForRender(this.source, update, onError ? fail : undefined);
  }

  map<V>(
    nextProject: (value: U) => V,
    nextEqual?: EqualityFn<V>
  ): LiveValue<V, C> {
    return mapLive(this, nextProject, nextEqual);
  }

  if(truthy: Renderable, fallback?: Renderable) {
    return conditionalLive(this, truthy, fallback);
  }

  branch(
    project: (value: U) => Renderable,
    options?: { key?: (value: U) => unknown }
  ): DynamicVNode {
    return branchLive(this, project, options);
  }

  each<Item>(
    this: LiveValue<readonly Item[], C>,
    project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
  ): KeyedVNode {
    return eachLive(this, project);
  }
}

const readField = (value: unknown, property: PropertyKey) =>
  value === null || value === undefined
    ? undefined
    : (value as Record<PropertyKey, unknown>)[property];

type FieldListener<C> =
  | LiveListener<unknown, C>
  | { notify(value: unknown, context?: C): void };

class FieldLiveValue<T, C> implements LiveValue<unknown, C> {
  declare next: FieldLiveValue<unknown, C> | undefined;
  private listeners: FieldListener<C> | Set<FieldListener<C>> | undefined;

  constructor(
    private readonly source: LiveValue<T, C>,
    readonly property: PropertyKey
  ) {}

  get [LIVE_VALUE]() {
    return true as const;
  }

  get() {
    return readField(this.source.get(), this.property);
  }

  subscribe(listener: LiveListener<unknown, C>) {
    this.addListener(listener);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      this.removeListener(listener);
    };
  }

  addListener(listener: FieldListener<C>) {
    const current = this.listeners;
    if (!current) this.listeners = listener;
    else if (current instanceof Set) current.add(listener);
    else this.listeners = new Set([current, listener]);
  }

  removeListener(listener: FieldListener<C>) {
    const listeners = this.listeners;
    if (listeners === listener) {
      this.listeners = undefined;
    } else if (listeners instanceof Set) {
      listeners.delete(listener);
      if (listeners.size === 1) this.listeners = listeners.values().next().value;
    }
  }

  update(previous: unknown, next: unknown, context?: C) {
    const previousField = readField(previous, this.property);
    const nextField = readField(next, this.property);
    if (Object.is(previousField, nextField)) return;
    const listeners = this.listeners;
    if (!listeners) return;
    if (listeners instanceof Set) {
      for (const listener of Array.from(listeners)) {
        if (typeof listener === "function") listener(nextField, context);
        else listener.notify(nextField, context);
      }
    } else if (typeof listeners === "function") listeners(nextField, context);
    else listeners.notify(nextField, context);
  }

  map<U>(
    project: (value: unknown) => U,
    isEqual?: EqualityFn<U>
  ): LiveValue<U, C> {
    return mapLive(this, project, isEqual);
  }

  if(truthy: Renderable, fallback?: Renderable) {
    return conditionalLive(this, truthy, fallback);
  }

  branch(
    project: (value: unknown) => Renderable,
    options?: { key?: (value: unknown) => unknown }
  ): DynamicVNode {
    return branchLive(this, project, options);
  }

  each<Item>(
    this: LiveValue<readonly Item[], C>,
    project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
  ): KeyedVNode {
    return eachLive(this, project);
  }
}

export function getRowField(live: LiveValue<unknown, unknown>) {
  return live instanceof FieldLiveValue ? live : undefined;
}

function mapLive<T, U, C>(
  source: LiveValue<T, C>,
  project: (value: T) => U,
  isEqual: EqualityFn<U> = Object.is
): LiveValue<U, C> {
  return new MappedLiveValue(source, project, isEqual);
}

const MUTABLE_CURRENT = Symbol("nexus-dom.mutable-current");
const MUTABLE_LISTENERS = Symbol("nexus-dom.mutable-listeners");
const MUTABLE_FIELDS = Symbol("nexus-dom.mutable-fields");
// Keep narrow rows on the field objects themselves, then use indexed lookup.
const INLINE_FIELD_LIMIT = 4;

type MutableListeners<T, C> =
  | LiveListener<T, C>
  | Set<LiveListener<T, C>>
  | undefined;

type MutableFields<C> =
  | FieldLiveValue<unknown, C>
  | Map<PropertyKey, FieldLiveValue<unknown, C>>
  | undefined;

class MutableLiveValue<T, C> implements LiveValue<T, C> {
  readonly [LIVE_VALUE] = true as const;
  private [MUTABLE_CURRENT]: T;
  private [MUTABLE_LISTENERS]: MutableListeners<T, C>;
  private [MUTABLE_FIELDS]: MutableFields<C>;

  constructor(initial: T) {
    this[MUTABLE_CURRENT] = initial;
  }

  get() {
    return this[MUTABLE_CURRENT];
  }

  subscribe(listener: LiveListener<T, C>) {
    const current = this[MUTABLE_LISTENERS];
    if (!current) this[MUTABLE_LISTENERS] = listener;
    else if (current instanceof Set) current.add(listener);
    else this[MUTABLE_LISTENERS] = new Set([current, listener]);

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const listeners = this[MUTABLE_LISTENERS];
      if (listeners === listener) {
        this[MUTABLE_LISTENERS] = undefined;
      } else if (listeners instanceof Set) {
        listeners.delete(listener);
        if (listeners.size === 1) {
          this[MUTABLE_LISTENERS] = listeners.values().next().value;
        }
      }
    };
  }

  map<U>(
    project: (value: T) => U,
    isEqual?: EqualityFn<U>
  ): LiveValue<U, C> {
    return mapLive(this, project, isEqual);
  }

  if(truthy: Renderable, fallback?: Renderable) {
    return conditionalLive(this, truthy, fallback);
  }

  branch(
    project: (value: T) => Renderable,
    options?: { key?: (value: T) => unknown }
  ): DynamicVNode {
    return branchLive(this, project, options);
  }

  each<Item>(
    this: LiveValue<readonly Item[], C>,
    project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
  ): KeyedVNode {
    return eachLive(this, project);
  }

  $field(property: PropertyKey): LiveValue<unknown, C> {
    const fields = this[MUTABLE_FIELDS];
    if (!fields) {
      const field = new FieldLiveValue(this, property);
      this[MUTABLE_FIELDS] = field;
      return field;
    }
    if (fields instanceof Map) {
      let field = fields.get(property);
      if (!field) {
        field = new FieldLiveValue(this, property);
        fields.set(property, field);
      }
      return field;
    }
    let last = fields;
    let count = 1;
    while (last.property !== property && last.next) {
      last = last.next;
      count++;
    }
    if (last.property === property) return last;
    const field = new FieldLiveValue(this, property);
    last.next = field;
    if (count === INLINE_FIELD_LIMIT) {
      const cache = new Map<PropertyKey, FieldLiveValue<unknown, C>>();
      for (let entry: FieldLiveValue<unknown, C> | undefined = fields; entry; entry = entry.next) {
        cache.set(entry.property, entry);
      }
      this[MUTABLE_FIELDS] = cache;
    }
    return field;
  }

  set(value: T, context?: C) {
    const previous = this[MUTABLE_CURRENT];
    if (Object.is(previous, value)) return;
    this[MUTABLE_CURRENT] = value;
    const listeners = this[MUTABLE_LISTENERS];
    if (listeners instanceof Set) {
      for (const listener of Array.from(listeners)) listener(value, context);
    } else if (listeners) {
      listeners(value, context);
    }

    const fields = this[MUTABLE_FIELDS];
    if (!fields) return;
    if (fields instanceof Map) {
      for (const field of fields.values()) {
        field.update(previous, value, context);
      }
    } else {
      for (let field: FieldLiveValue<unknown, C> | undefined = fields; field; field = field.next) {
        field.update(previous, value, context);
      }
    }
  }
}

const mutableItemProxyHandler: ProxyHandler<
  MutableLiveValue<unknown, unknown>
> = {
  get(target, property, receiver) {
    if (property === RENDER_SUBSCRIBE) return undefined;
    if (property in target) return Reflect.get(target, property, receiver);
    return target.$field(property);
  },
};

class RowContext implements LiveRowContext {
  #ownerOrId: Owner | string;

  constructor(owner: Owner) {
    this.#ownerOrId = owner;
  }

  get id() {
    const ownerOrId = this.#ownerOrId;
    return typeof ownerOrId === "string"
      ? ownerOrId
      : (this.#ownerOrId = ownerOrId.id());
  }
}

export function createMutableLiveItem<T, C>(initial: T, owner: Owner) {
  const mutable = new MutableLiveValue<T, C>(initial);

  const item = new Proxy(
    mutable,
    mutableItemProxyHandler as ProxyHandler<MutableLiveValue<T, C>>
  ) as unknown as LiveItem<T, C>;

  return {
    live: item,
    controller: mutable,
    row: new RowContext(owner),
  };
}

function branchLive<T, C>(
  source: LiveValue<T, C>,
  project: (value: T) => Renderable,
  options?: { key?: (value: T) => unknown }
): DynamicVNode {
  return {
    kind: "dynamic",
    source: source as LiveValue<unknown, unknown>,
    project: project as (value: unknown) => Renderable,
    ...(options?.key
      ? { key: options.key as (value: unknown) => unknown }
      : {}),
  };
}

function eachLive<Item, C>(
  source: LiveValue<readonly Item[], C>,
  project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
): KeyedVNode {
  const stateKey = sourceKeys.get(source);
  return {
    kind: "keyed",
    source: source as LiveValue<readonly unknown[], unknown>,
    ...(stateKey === undefined ? {} : { stateKey }),
    project: project as (item: LiveItem<unknown, unknown>, row: LiveRowContext) => Renderable,
  };
}

function selectorLive<S extends object, R, C>(
  nexus: NexusSource<S, C>,
  selector: (state: S) => R,
  isEqual: EqualityFn<R> = Object.is,
  sourceKey?: PropertyKey,
  track = (state: S) => trackSelector(state, selector)
): LiveValue<R, C> {
  const live: LiveValue<R, C> & RenderSubscription<R, C> = {
    [LIVE_VALUE]: true,
    get: () => selector(nexus.get()),
    subscribe(listener: LiveListener<R, C>) {
      return live[RENDER_SUBSCRIBE]!(listener);
    },
    [RENDER_SUBSCRIBE](listener, onError) {
      const tracked = track(nexus.get());
      let dependencies = tracked.dependencies;
      let disposed = false;
      let unsubscribe = () => {};

      const project = (state: S) => {
        const next = track(state);

        if (!sameDependencies(dependencies, next.dependencies)) {
          const previousUnsubscribe = unsubscribe;
          dependencies = next.dependencies;
          unsubscribe = nexus.subscribe(handle, dependencies);
          previousUnsubscribe();
        }

        return next.value;
      };
      const { update } = trackLiveUpdates(tracked.value, project, isEqual, listener, onError);
      const handle = (state: S, context?: C) => {
        if (!disposed) update(state, context);
      };

      unsubscribe = nexus.subscribe(handle, dependencies);

      return () => {
        if (disposed) return;
        disposed = true;
        unsubscribe();
      };
    },
    map<U>(project: (value: R) => U, nextEqual?: EqualityFn<U>) {
      return mapLive(this, project, nextEqual);
    },
    if(truthy, fallback) {
      return conditionalLive(this, truthy, fallback);
    },
    branch(
      project: (value: R) => Renderable,
      options?: { key?: (value: R) => unknown }
    ) {
      return branchLive(this, project, options);
    },
    each<Item>(
      this: LiveValue<readonly Item[], C>,
      project: (item: LiveItem<Item, C>, row: LiveRowContext) => Renderable,
    ) {
      return eachLive(this, project);
    },
  };
  if (sourceKey !== undefined) sourceKeys.set(live, sourceKey);
  return live;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***bind***:
 * creates stable live bindings for the fields of an existing Nexus store.
 * @param nexus store to read and subscribe to.
 * @returns the cached bindings for the fields.
 * @example
 * ```tsx
 * const $ = bind(nexus);
 * render(<span>{$.count}</span>, "#app");
 * ```
 */
export function bind<
  S extends Record<string, any>,
  A extends Record<string, any>
>(
  nexus: Nexus<S, A>
): BoundState<S, UpdateContext>;
/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***bind***:
 * creates stable live bindings from a compatible state source.
 * @param nexus source implementing `get` and `subscribe`.
 * @returns the cached bindings for the fields.
 */
export function bind<S extends object, C = unknown>(
  nexus: NexusSource<S, C>
): BoundState<S, C>;
export function bind<S extends object, C = unknown>(
  nexus: NexusSource<S, C>
): BoundState<S, C> {
  const existing = bindingCache.get(nexus);
  if (existing) return existing as BoundState<S, C>;

  const cache = new Map<PropertyKey, LiveValue<unknown, C>>();

  const binding = new Proxy(Object.create(null) as BoundState<S, C>, {
    get(_target, property) {
      let value = cache.get(property);
      if (!value) {
        value = selectorLive(
          nexus,
          (state) => state[property as keyof S],
          Object.is,
          property
        );
        cache.set(property, value);
      }
      return value;
    },
  });

  bindingCache.set(nexus, binding);
  return binding;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***isLiveValue***:
 * checks whether a value is a Nexus DOM live binding.
 * @param value the value to narrow.
 * @returns whether the value implements the live-value protocol.
 */
export function isLiveValue(value: unknown): value is LiveValue<unknown, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as Partial<LiveValue<unknown>>)[LIVE_VALUE] === true
  );
}

export function createTrackedSelector<S extends object, R, C>(
  source: NexusSource<S, C>,
  selector: (state: S) => R,
  isEqual?: EqualityFn<R>,
  track?: (state: S) => ReturnType<typeof trackSelector<S, R>>
): LiveValue<R, C> {
  const live = selectorLive(source, selector, isEqual, undefined, track);
  selectorSources.set(live, source);
  return live;
}

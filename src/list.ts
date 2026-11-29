import type { Getter, Setter, UpdateContext } from "nexus-state";
import { nexusDOMError } from "./errors.js";

type RecordAny = Record<string, any>;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ArrayKey***:
 * selects the state keys whose values are arrays.
 */
export type ArrayKey<S extends RecordAny> = {
  [K in keyof S]: S[K] extends readonly unknown[] ? K : never;
}[keyof S];

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ArrayItem***:
 * infers the element type of a mutable or readonly array.
 */
export type ArrayItem<T> = T extends readonly (infer Item)[] ? Item : never;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ListOperation***:
 * describes a typed array mutation carried in `UpdateContext.meta`.
 */
export type ListOperation =
  | { id: number; key: PropertyKey; type: "insert"; index: number; count: number }
  | { id: number; key: PropertyKey; type: "remove"; index: number; count: number }
  | { id: number; key: PropertyKey; type: "move"; from: number; to: number }
  | { id: number; key: PropertyKey; type: "replace"; index: number }
  | { id: number; key: PropertyKey; type: "reorder" }
  | {
      id: number;
      key: PropertyKey;
      type: "batch";
      operations: readonly ListOperation[];
    };

type ListOperationWithoutId = ListOperation extends infer Operation
  ? Operation extends { id: number }
    ? Omit<Operation, "id">
    : never
  : never;

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ListController***:
 * updates a Nexus array and records the operation for keyed rendering.
 * @description
 * Call these methods to write a new array to the store. A direct live
 * binding can use the recorded operation to update its existing rows.
 * `batch()` takes a synchronous callback and commits one array update.
 * Its second argument reads the pending array.
 * @example
 * ```ts
 * list("tasks").batch((tasks) => {
 *   tasks.move(2, 0);
 *   tasks.remove(1);
 * });
 * ```
 */
export interface ListController<Item> {
  append(...items: Item[]): void;
  insert(index: number, ...items: Item[]): void;
  remove(index: number, count?: number): void;
  move(from: number, to: number): void;
  replace(index: number, item: Item): void;
  reverse(): void;
  batch<Run extends (list: ListController<Item>, getItems: () => readonly Item[]) => void>(
    run: Run & (ReturnType<Run> extends void ? unknown : never)
  ): void;
}

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.png)
 * ### ***ListHelpers***:
 * provides typed list operations for arrays in a Nexus store.
 */
export interface ListHelpers<S extends RecordAny> {
  list<K extends ArrayKey<S>>(key: K): ListController<ArrayItem<S[K]>>;
}

const contextFor = (operation: ListOperation): UpdateContext => ({
  source: `list.${operation.type}`,
  meta: { nexusDOM: { list: operation } },
});

let nextOperationId = 1;
const operationPayloads = new WeakMap<object, unknown>();
const arrayRevisions = new WeakMap<readonly unknown[], number>();
const operationRanges = new WeakMap<ListOperation, { before: number; after: number }>();
let nextArrayRevision = 1;
const noPayload = Symbol("nexus-dom.no-list-payload");

function arrayRevision(items: readonly unknown[]) {
  let revision = arrayRevisions.get(items);
  if (revision === undefined) arrayRevisions.set(items, (revision = nextArrayRevision++));
  return revision;
}

function createOperation<T extends ListOperationWithoutId>(
  operation: T,
  payload: unknown = noPayload
): ListOperation {
  const created = { ...operation, id: nextOperationId++ } as ListOperation;
  if (payload !== noPayload) operationPayloads.set(created, payload);
  return created;
}

function assertIndex(index: number, length: number, allowEnd = false) {
  const maximum = allowEnd ? length : length - 1;
  if (!Number.isInteger(index) || index < 0 || index > maximum) {
    throw nexusDOMError(
      "INVALID_LIST_INDEX",
      maximum < 0
        ? `List index ${index} is invalid. The list is empty.`
        : `List index ${index} is outside 0..${maximum}.`
    );
  }
}

export function createListHelpers<S extends RecordAny>(
  get: Getter<S>,
  set: Setter<S>
): ListHelpers<S> {
  const controllers = new Map<PropertyKey, ListController<unknown>>();

  return {
    list<K extends ArrayKey<S>>(key: K) {
      const cached = controllers.get(key);
      if (cached) return cached as ListController<ArrayItem<S[K]>>;

      let transaction:
        | {
            items: ArrayItem<S[K]>[];
            operations: ListOperation[];
          }
        | undefined;
      const read = (): readonly ArrayItem<S[K]>[] => {
        const items = transaction?.items ?? get(key);
        if (!Array.isArray(items)) {
          throw nexusDOMError(
            "INVALID_LIST_FIELD",
            `The state field "${String(key)}" must be an array to use list().`
          );
        }
        return items;
      };
      const write = (
        before: readonly ArrayItem<S[K]>[],
        items: ArrayItem<S[K]>[],
        operation: ListOperation
      ) => {
        if (transaction) {
          transaction.items = items;
          transaction.operations.push(operation);
          return;
        }
        commit(before, items, operation);
      };
      const commit = (
        before: readonly ArrayItem<S[K]>[],
        after: ArrayItem<S[K]>[],
        operation: ListOperation
      ) => {
        operationRanges.set(operation, {
          before: arrayRevision(before),
          after: arrayRevision(after),
        });
        set({ [key]: after } as Partial<S>, contextFor(operation));
      };

      const controller: ListController<ArrayItem<S[K]>> = {
        append(...items) {
          if (items.length === 0) return;
          const current = read();
          write(current, [...current, ...items], createOperation({
            key,
            type: "insert",
            index: current.length,
            count: items.length,
          }, [...items]));
        },
        insert(index, ...items) {
          if (items.length === 0) return;
          const current = read();
          assertIndex(index, current.length, true);
          write(current, [...current.slice(0, index), ...items, ...current.slice(index)], createOperation({
            key,
            type: "insert",
            index,
            count: items.length,
          }, [...items]));
        },
        remove(index, count = 1) {
          const current = read();
          assertIndex(index, current.length);
          if (
            !Number.isInteger(count) ||
            count < 1 ||
            index + count > current.length
          ) {
            throw nexusDOMError(
              "INVALID_LIST_REMOVE_COUNT",
              `Cannot remove ${count} item(s) from index ${index} in a list of ${current.length}.`
            );
          }
          write(current, [...current.slice(0, index), ...current.slice(index + count)], createOperation({
            key,
            type: "remove",
            index,
            count,
          }));
        },
        move(from, to) {
          const before = read();
          assertIndex(from, before.length);
          assertIndex(to, before.length);
          if (from === to) return;
          const current = [...before];
          const [item] = current.splice(from, 1);
          current.splice(to, 0, item!);
          write(before, current, createOperation({ key, type: "move", from, to }));
        },
        replace(index, item) {
          const before = read();
          assertIndex(index, before.length);
          const current = [...before];
          current[index] = item;
          write(before, current, createOperation({ key, type: "replace", index }, item));
        },
        reverse() {
          const current = read();
          if (current.length < 2) return;
          write(current, [...current].reverse(), createOperation({ key, type: "reorder" }));
        },
        batch(run) {
          if (transaction) {
            run(controller, read);
            return;
          }

          const before = read();
          const completed = { items: [...before], operations: [] as ListOperation[] };
          transaction = completed;
          try {
            run(controller, read);
          } finally {
            transaction = undefined;
          }
          if (completed.operations.length === 0) return;
          if (read() !== before) {
            throw nexusDOMError(
              "LIST_BATCH_CONFLICT",
              `The "${String(key)}" array changed during list.batch(). Update it using the batch commands, or call set() outside the batch.`
            );
          }
          const operation = createOperation({
            key,
            type: "batch",
            operations: completed.operations,
          });
          commit(before, completed.items, operation);
        },
      };

      controllers.set(key, controller as ListController<unknown>);
      return controller;
    },
  };
}

export function readListOperation(
  context: unknown,
  stateKey: PropertyKey | undefined,
  before: readonly unknown[],
  after: readonly unknown[]
): ListOperation | undefined {
  if (stateKey === undefined || !context || typeof context !== "object") return;
  const meta = (context as { meta?: unknown }).meta;
  if (!meta || typeof meta !== "object") return;
  const nexusDOM = (meta as { nexusDOM?: unknown }).nexusDOM;
  if (!nexusDOM || typeof nexusDOM !== "object") return;
  const operation = (nexusDOM as { list?: unknown }).list;
  if (!operation || typeof operation !== "object") return;
  const candidate = operation as ListOperation;
  const range = operationRanges.get(candidate);
  return range &&
    candidate.key === stateKey &&
    range.before === arrayRevisions.get(before) &&
    range.after === arrayRevisions.get(after)
    ? candidate
    : undefined;
}

export function readListOperationPayload(operation: ListOperation): unknown {
  return operationPayloads.get(operation);
}

export function hasListOperationPayload(operation: ListOperation): boolean {
  return operationPayloads.has(operation);
}

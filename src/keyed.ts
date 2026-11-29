import { Owner } from "./owner.js";
import { runDisposal, throwAfterDisposal } from "./disposal.js";
import { createMutableLiveItem, subscribeForRender } from "./live.js";
import { inferredRowKey, resolveRowKeys, type RowKey } from "./row-identity.js";
import {
  hasListOperationPayload,
  readListOperation,
  readListOperationPayload,
  type ListOperation,
} from "./list.js";
import type { Scheduler } from "./scheduler.js";
import type { KeyedVNode, Renderable } from "./types.js";

interface KeyedBlock {
  readonly key: RowKey;
  nodes: BlockNodes;
  owner: Owner;
  controller: RowItem["controller"];
  live?: RowItem["live"];
  row?: RowItem["row"];
  view?: Renderable;
}

type RowItem = ReturnType<typeof createMutableLiveItem<unknown, unknown>>;
type BlockNodes = Node | Node[];

export interface MountedKeyedRegion {
  readonly start: Node;
  readonly end: Node;
  update(vnode: KeyedVNode): void;
}

interface MountKeyedOptions<C> {
  target: Node;
  owner: Owner;
  vnode: KeyedVNode;
  scheduler: Scheduler<C>;
  renderInto(view: Renderable, target: Node, owner: Owner): void;
  reconcileView(previous: Renderable, next: Renderable, nodes: readonly Node[], owner: Owner): boolean;
  register?: (region: MountedKeyedRegion) => void;
  preparePatch(owner: Owner): void;
  hydration?: {
    node: Node | null;
    hydrateInto(
      view: Renderable,
      target: Node,
      owner: Owner,
      node: Node | null
    ): Node | null;
  };
}

function firstNode(nodes: BlockNodes) {
  return Array.isArray(nodes) ? nodes[0]! : nodes;
}

function lastNode(nodes: BlockNodes) {
  return Array.isArray(nodes) ? nodes.at(-1)! : nodes;
}

function removeNodes(nodes: BlockNodes) {
  if (!Array.isArray(nodes)) {
    nodes.parentNode?.removeChild(nodes);
    return;
  }
  for (const node of nodes) node.parentNode?.removeChild(node);
}

function removeBlock(block: KeyedBlock) {
  try {
    block.owner.dispose();
  } finally {
    removeNodes(block.nodes);
  }
}

type StatefulParentNode = ParentNode & {
  moveBefore?(node: Node, reference: Node | null): void;
};

function moveBlockBefore(block: KeyedBlock, reference: Node) {
  if (lastNode(block.nodes).nextSibling === reference) return;
  const parent = reference.parentNode as StatefulParentNode | null;
  if (!parent) return;
  const nodes = Array.isArray(block.nodes) ? block.nodes : [block.nodes];
  for (const node of nodes) {
    if (parent.moveBefore) parent.moveBefore(node, reference);
    else parent.insertBefore(node, reference);
  }
}

function findIncreasingPositions(values: readonly number[]) {
  const tails: number[] = [];
  const previous = new Array<number>(values.length).fill(-1);

  for (let index = 0; index < values.length; index++) {
    const value = values[index];
    if (value === undefined || value < 0) continue;

    let low = 0;
    let high = tails.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const tailIndex = tails[middle];
      const tailValue = tailIndex === undefined ? -1 : values[tailIndex] ?? -1;
      if (tailValue < value) low = middle + 1;
      else high = middle;
    }

    if (low > 0) previous[index] = tails[low - 1] ?? -1;
    tails[low] = index;
  }

  const positions = new Set<number>();
  let cursor = tails.at(-1) ?? -1;
  while (cursor >= 0) {
    positions.add(cursor);
    cursor = previous[cursor] ?? -1;
  }
  return positions;
}

function longestIncreasingPositions(
  values: readonly number[],
  requiredIndex?: number
) {
  const requiredValue =
    requiredIndex === undefined ? undefined : values[requiredIndex];
  if (
    requiredIndex === undefined ||
    requiredValue === undefined ||
    requiredValue < 0
  ) {
    return findIncreasingPositions(values);
  }

  const before = values.map((value, index) =>
    index < requiredIndex && value < requiredValue ? value : -1
  );
  const after = values.map((value, index) =>
    index > requiredIndex && value > requiredValue ? value : -1
  );
  return new Set([
    ...findIncreasingPositions(before),
    requiredIndex,
    ...findIncreasingPositions(after),
  ]);
}

function blockContains(block: KeyedBlock, node: Node | null) {
  if (!node) return false;
  const nodes = Array.isArray(block.nodes) ? block.nodes : [block.nodes];
  return nodes.some(
    (root) =>
      root === node ||
      (root.nodeType === Node.ELEMENT_NODE && (root as Element).contains(node))
  );
}

function renderNodes(
  document: Document,
  view: Renderable,
  owner: Owner,
  renderInto: MountKeyedOptions<unknown>["renderInto"]
) {
  const fragment = document.createDocumentFragment();
  renderInto(view, fragment, owner);
  if (fragment.childNodes.length === 0) fragment.appendChild(document.createTextNode(""));
  const nodes =
    fragment.childNodes.length === 1
      ? fragment.firstChild!
      : Array.from(fragment.childNodes);
  return {
    fragment,
    nodes,
  };
}

export function mountKeyedRegion<C>({
  target,
  owner,
  vnode,
  scheduler,
  renderInto,
  reconcileView,
  register,
  preparePatch,
  hydration,
}: MountKeyedOptions<C>) {
  const document = target.ownerDocument ?? (target as Document);
  const start = register ? document.createTextNode("") : undefined;
  const end = document.createTextNode("");
  if (start) target.insertBefore(start, hydration ? hydration.node : null);
  if (!hydration) target.appendChild(end);

  const token = {};
  const blocks = new Map<RowKey, KeyedBlock>();
  let currentBlocks: KeyedBlock[] = [];
  let active = true;
  let source = vnode.source;
  let nextSource = source;
  let nextItems = source.get();
  let renderedItems: readonly unknown[] | undefined = nextItems;
  let operationStart = nextItems;
  let nextOperation: ListOperation | ListOperation[] | undefined;
  let pending = false;
  let queued = false;
  let project = vnode.project;
  let nextProject = project;
  let updateContext: unknown;
  let sourceError: { error: unknown } | undefined;
  let initialFragment: DocumentFragment | undefined = hydration
    ? undefined
    : document.createDocumentFragment();
  let hydrationCursor = hydration?.node;
  let initialHydration = hydration !== undefined;
  const regionId = owner.reserveIdSegment("l");
  let nextSlot = 0;
  const allocateKey = () => ({ slot: nextSlot++ });

  const renderInitialNodes = (view: Renderable, blockOwner: Owner) => {
    const fragment = initialFragment!;
    const previousLast = fragment.lastChild;
    renderInto(view, fragment, blockOwner);
    if (fragment.lastChild === previousLast) {
      fragment.appendChild(document.createTextNode(""));
    }
    const first = (previousLast ? previousLast.nextSibling : fragment.firstChild)!;
    if (!first.nextSibling) return first;
    const nodes: Node[] = [];
    let node: Node | null = first;
    while (node) {
      nodes.push(node);
      node = node.nextSibling;
    }
    return nodes;
  };

  const createBlock = (key: RowKey, item: unknown): KeyedBlock => {
    // The keyed region disposes each block; the owner still inherits its error scope.
    const blockOwner = new Owner(owner, false, owner.keyedIdSegment(regionId, key));
    const mutable = createMutableLiveItem<unknown, unknown>(item, blockOwner);
    // Only retain the previous JSX and its inputs when a parent can patch this list.
    const block: KeyedBlock = register
      ? {
          key,
          owner: blockOwner,
          nodes: end,
          controller: mutable.controller,
          live: mutable.live,
          row: mutable.row,
          view: undefined,
        }
      : { key, owner: blockOwner, nodes: end, controller: mutable.controller };
    try {
      const view = project(mutable.live, mutable.row);
      if (register) {
        preparePatch(blockOwner);
        block.view = view;
      }
      if (initialHydration) {
        const previous = hydrationCursor
          ? hydrationCursor.previousSibling
          : target.lastChild;
        hydrationCursor = hydration!.hydrateInto(
          view,
          target,
          block.owner,
          hydrationCursor ?? null
        );
        const nodes: Node[] = [];
        let current = previous ? previous.nextSibling : target.firstChild;
        while (current && current !== hydrationCursor) {
          nodes.push(current);
          current = current.nextSibling;
        }
        if (nodes.length === 0) {
          const empty = document.createTextNode("");
          target.insertBefore(empty, hydrationCursor ?? null);
          nodes.push(empty);
        }
        block.nodes = nodes.length === 1 ? nodes[0]! : nodes;
      } else if (initialFragment) {
        block.nodes = renderInitialNodes(view, block.owner);
      } else {
        const rendered = renderNodes(document, view, block.owner, renderInto);
        block.nodes = rendered.nodes;
        end.parentNode?.insertBefore(rendered.fragment, end);
        if (owner.isMounted()) block.owner.mount();
      }
    } catch (error) {
      throwAfterDisposal(error, () => {
        if (!initialHydration && block.nodes !== end) removeBlock(block);
        else block.owner.dispose();
      });
    }
    return block;
  };

  owner.addMount(() => {
    for (const block of currentBlocks) block.owner.mount();
  });

  const reorderBlocks = (nextBlocks: KeyedBlock[], oldPositions: Map<RowKey, number>) => {
    let last = -1;
    if (nextBlocks.every((block) => {
      const position = oldPositions.get(block.key);
      if (position === undefined || position <= last) return false;
      last = position;
      return true;
    })) {
      // Filtering can remove rows while leaving all surviving nodes in order.
      currentBlocks = nextBlocks;
      return;
    }
    const positions = nextBlocks.map((block) => oldPositions.get(block.key) ?? -1);
    const parent = end.parentNode as StatefulParentNode | null;
    const activeElement = document.activeElement;
    const activeIndex = parent?.moveBefore
      ? -1
      : nextBlocks.findIndex((block) => blockContains(block, activeElement));
    const stablePositions = longestIncreasingPositions(
      positions,
      activeIndex < 0 ? undefined : activeIndex
    );

    for (let index = nextBlocks.length - 1; index >= 0; index--) {
      const block = nextBlocks[index]!;
      const after = nextBlocks[index + 1];
      if (positions[index] === -1 || !stablePositions.has(index)) {
        moveBlockBefore(block, after ? firstNode(after.nodes) : end);
      }
    }
    currentBlocks = nextBlocks;
  };

  const reconcile = (
    items: readonly unknown[],
    attempt: (cleanup: () => void) => void,
    context?: unknown
  ) => {
    if (
      !initialFragment && !initialHydration &&
      items.length === currentBlocks.length &&
      currentBlocks.every((block, index) => inferredRowKey(items[index]) === block.key)
    ) {
      // Server refreshes often replace row values without changing their order.
      currentBlocks.forEach((block, index) => {
        if (!Object.is(block.controller.get(), items[index])) {
          block.controller.set(items[index], context);
        }
      });
      return;
    }
    const nextBlocks: KeyedBlock[] = [];
    // Reuse an anonymous row only when the value has a single match on
    // both sides. Equal duplicates have no distinguishable array identity.
    let previousAnonymous: Map<unknown, KeyedBlock | null> | undefined;
    let nextValues: Map<unknown, number> | undefined;
    for (const block of currentBlocks) {
      if (typeof block.key !== "object") continue;
      const item = block.controller.get();
      previousAnonymous ??= new Map();
      previousAnonymous.set(item, previousAnonymous.has(item) ? null : block);
    }
    if (previousAnonymous) {
      nextValues = new Map();
      for (const item of items) nextValues.set(item, (nextValues.get(item) ?? 0) + 1);
    }
    const keys = resolveRowKeys(items, (item) => {
      const previous = previousAnonymous?.get(item);
      if (previous && nextValues?.get(item) === 1 && Object.is(previous.controller.get(), item)) {
        return previous.key;
      }
      return allocateKey();
    });
    const nextKeys = new Set(keys);
    const oldPositions = new Map(
      currentBlocks.map((block, index) => [block.key, index] as const)
    );
    keys.forEach((key, index) => {
      const item = items[index];
      let block = blocks.get(key);
      if (!block) {
        block = createBlock(key, item);
        blocks.set(key, block);
      } else if (!Object.is(block.controller.get(), item)) {
        block.controller.set(item, context);
      }
      nextBlocks.push(block);
    });

    for (const [key, block] of blocks) {
      if (nextKeys.has(key)) continue;
      blocks.delete(key);
      attempt(() => removeBlock(block));
    }

    if (initialFragment) {
      end.parentNode?.insertBefore(initialFragment, end);
      initialFragment = undefined;
      currentBlocks = nextBlocks;
      return;
    }

    if (initialHydration) {
      target.insertBefore(end, hydrationCursor ?? null);
      initialHydration = false;
      currentBlocks = nextBlocks;
      return;
    }

    reorderBlocks(nextBlocks, oldPositions);
  };

  const applyOperation = (
    operation: ListOperation,
    items: readonly unknown[],
    attempt: (cleanup: () => void) => void,
    context?: unknown,
    validateFinalState = true
  ): boolean => {
    if (operation.type === "batch") {
      for (const nested of operation.operations) {
        if (!applyOperation(nested, items, attempt, context, false)) return false;
      }
      return !validateFinalState || currentBlocks.length === items.length;
    }

    if (operation.type === "insert") {
      if (
        !Number.isInteger(operation.index) ||
        !Number.isInteger(operation.count) ||
        operation.index < 0 ||
        operation.index > currentBlocks.length ||
        operation.count < 1
      ) {
        return false;
      }
      if (
        validateFinalState &&
        items.length !== currentBlocks.length + operation.count
      ) {
        return false;
      }
      const payload = readListOperationPayload(operation);
      if (!Array.isArray(payload) || payload.length !== operation.count) return false;
      const keyedItems = payload.map((item) => ({ item, key: inferredRowKey(item) ?? allocateKey() }));
      const insertedKeys = new Set<RowKey>();
      for (const { key } of keyedItems) {
        if (blocks.has(key) || insertedKeys.has(key)) return false;
        insertedKeys.add(key);
      }

      const inserted: KeyedBlock[] = [];
      for (const { item, key } of keyedItems) {
        const block = createBlock(key, item);
        blocks.set(key, block);
        inserted.push(block);
      }
      currentBlocks.splice(operation.index, 0, ...inserted);
      let reference = currentBlocks[operation.index + inserted.length]
        ? firstNode(currentBlocks[operation.index + inserted.length]!.nodes)
        : end;
      for (let index = inserted.length - 1; index >= 0; index--) {
        const block = inserted[index];
        if (!block) continue;
        moveBlockBefore(block, reference);
        reference = firstNode(block.nodes);
      }
      return true;
    }

    if (operation.type === "remove") {
      if (
        !Number.isInteger(operation.index) ||
        !Number.isInteger(operation.count) ||
        operation.index < 0 ||
        operation.count < 1 ||
        operation.index + operation.count > currentBlocks.length
      ) {
        return false;
      }
      if (
        validateFinalState &&
        items.length !== currentBlocks.length - operation.count
      ) {
        return false;
      }
      const removed = currentBlocks.splice(operation.index, operation.count);
      if (removed.length !== operation.count) return false;
      for (const block of removed) {
        blocks.delete(block.key);
        attempt(() => removeBlock(block));
      }
      return true;
    }

    if (operation.type === "move") {
      if (
        !Number.isInteger(operation.from) ||
        !Number.isInteger(operation.to) ||
        operation.from < 0 ||
        operation.from >= currentBlocks.length ||
        operation.to < 0 ||
        operation.to >= currentBlocks.length
      ) {
        return false;
      }
      if (validateFinalState && items.length !== currentBlocks.length) return false;
      const block = currentBlocks[operation.from];
      if (!block) return false;
      if (validateFinalState) {
        const targetItem = items[operation.to];
        const matches = typeof block.key === "object"
          ? Object.is(targetItem, block.controller.get())
          : inferredRowKey(targetItem) === block.key;
        if (!matches) {
          return false;
        }
      }
      const parent = end.parentNode as StatefulParentNode | null;
      const activeElement = document.activeElement;
      if (!parent?.moveBefore && blockContains(block, activeElement)) {
        if (operation.from > operation.to) {
          let reference = currentBlocks[operation.from + 1]
            ? firstNode(currentBlocks[operation.from + 1]!.nodes)
            : end;
          for (
            let index = operation.from - 1;
            index >= operation.to;
            index--
          ) {
            const shifted = currentBlocks[index];
            if (!shifted) continue;
            moveBlockBefore(shifted, reference);
            reference = firstNode(shifted.nodes);
          }
        } else {
          const reference = firstNode(block.nodes);
          for (
            let index = operation.from + 1;
            index <= operation.to;
            index++
          ) {
            const shifted = currentBlocks[index];
            if (shifted) moveBlockBefore(shifted, reference);
          }
        }
        currentBlocks.splice(operation.from, 1);
        currentBlocks.splice(operation.to, 0, block);
        return true;
      }
      currentBlocks.splice(operation.from, 1);
      currentBlocks.splice(operation.to, 0, block);
      const reference = currentBlocks[operation.to + 1]
        ? firstNode(currentBlocks[operation.to + 1]!.nodes)
        : end;
      moveBlockBefore(block, reference);
      return true;
    }

    if (operation.type === "replace") {
      if (
        !Number.isInteger(operation.index) ||
        operation.index < 0 ||
        operation.index >= currentBlocks.length
      ) {
        return false;
      }
      if (validateFinalState && items.length !== currentBlocks.length) return false;
      const previous = currentBlocks[operation.index];
      const item = readListOperationPayload(operation);
      if (!previous || !hasListOperationPayload(operation)) return false;
      const key = inferredRowKey(item) ?? (typeof previous.key === "object" ? previous.key : allocateKey());
      if (key === previous.key) {
        previous.controller.set(item, context);
        return true;
      }
      if (blocks.has(key)) return false;

      const replacement = createBlock(key, item);
      blocks.delete(previous.key);
      attempt(() => removeBlock(previous));
      blocks.set(key, replacement);
      currentBlocks[operation.index] = replacement;
      const reference = currentBlocks[operation.index + 1]
        ? firstNode(currentBlocks[operation.index + 1]!.nodes)
        : end;
      moveBlockBefore(replacement, reference);
      return true;
    }

    if (operation.type === "reorder") {
      if (validateFinalState && items.length !== currentBlocks.length) return false;
      const oldPositions = new Map(currentBlocks.map((block, index) => [block.key, index] as const));
      reorderBlocks([...currentBlocks].reverse(), oldPositions);
      return true;
    }

    return false;
  };

  try {
    runDisposal((attempt) => reconcile(nextItems, attempt));
  } catch (error) {
    throwAfterDisposal(error, disposeBlocks);
  }

  if (start) register?.({
    start,
    end,
    update(next) {
      if (nextProject === next.project && nextSource === next.source) return;
      nextProject = next.project;
      nextSource = next.source;
      if (!queued) enqueue();
    },
  });

  function disposeBlocks() {
    runDisposal((attempt) => {
      for (const block of blocks.values()) attempt(() => removeBlock(block));
      blocks.clear();
      currentBlocks = [];
      if (start) start.parentNode?.removeChild(start);
      end.parentNode?.removeChild(end);
    });
  }

  function enqueue() {
    queued = true;
    scheduler.enqueue(token, flush, updateContext as C | undefined, (error) => owner.handleError(error));
  }

  function flush() {
    queued = false;
    if (!active) return;
    if (nextSource !== source) {
      const replacementSource = nextSource;
      const items = replacementSource.get();
      const stop = subscribe(replacementSource);
      unsubscribe();
      source = replacementSource;
      unsubscribe = stop;
      sourceError = undefined;
      nextItems = items;
      nextOperation = undefined;
      pending = items !== renderedItems && (
        !renderedItems ||
        renderedItems.length !== items.length ||
        items.some((item, index) => !Object.is(item, renderedItems![index]))
      );
      if (!pending) renderedItems = items;
    }
    if (sourceError) throw sourceError.error;
    const context = updateContext;
    updateContext = undefined;
    const previousBlocks = nextProject === project ? undefined : new Set(currentBlocks);
    project = nextProject;
    const operations = operationStart === renderedItems ? nextOperation : undefined;
    const items = nextItems;
    const hasDataUpdate = pending;
    pending = false;
    nextOperation = undefined;
    runDisposal((attempt) => {
      if (hasDataUpdate) {
        renderedItems = undefined;
        const applied = Array.isArray(operations)
          ? operations.every((operation, index) =>
              applyOperation(operation, items, attempt, context, index === operations.length - 1)
            )
          : operations && applyOperation(operations, items, attempt, context);
        if (!applied) reconcile(items, attempt, context);
        renderedItems = items;
      }
      if (!previousBlocks) return;
      for (let index = 0; index < currentBlocks.length; index++) {
        const block = currentBlocks[index]!;
        if (!previousBlocks.has(block)) continue;
        const view = project(block.live!, block.row!);
        const nodes = Array.isArray(block.nodes) ? block.nodes : [block.nodes];
        if (reconcileView(block.view, view, nodes, block.owner)) {
          block.view = view;
          continue;
        }
        const replacement = createBlock(block.key, block.controller.get());
        moveBlockBefore(replacement, firstNode(block.nodes));
        blocks.set(block.key, replacement);
        currentBlocks[index] = replacement;
        attempt(() => removeBlock(block));
      }
    });
  }

  let unsubscribe = () => {};
  owner.addCleanup(() => {
    active = false;
    scheduler.cancel(token);
    unsubscribe();
    disposeBlocks();
  });

  function subscribe(value: KeyedVNode["source"]) {
    return subscribeForRender(value, (items, context) => {
      sourceError = undefined;
      const previousItems = nextItems;
      nextItems = items;
      // A store action can combine several writes and carry only the last operation.
      const operation = readListOperation(context, vnode.stateKey, previousItems, items);
      if (!pending) {
        operationStart = previousItems;
        nextOperation = operation;
      }
      else if (!nextOperation || !operation) nextOperation = undefined;
      else if (Array.isArray(nextOperation)) nextOperation.push(operation);
      else nextOperation = [nextOperation, operation];
      pending = true;
      updateContext = context;
      enqueue();
    }, (error, context) => {
      sourceError = { error };
      updateContext = context;
      nextOperation = undefined;
      pending = true;
      enqueue();
    });
  }
  unsubscribe = subscribe(source);

  return hydrationCursor;
}

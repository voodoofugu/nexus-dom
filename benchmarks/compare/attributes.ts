import { component, createApp, store } from "nexus-dom";
import { jsx, jsxs } from "nexus-dom/jsx-runtime";

const sizes = [1_000, 10_000] as const;
type Size = typeof sizes[number];
type Row = { id: number; status: string; pressed: boolean; style: Record<string, string> };
interface Actions {
  refresh(alternate: boolean): void;
  moveLastToFront(): void;
  removeFirst(): void;
  markFirst(): void;
}

function createModel(count: Size) {
  const buildRows = (alternate: boolean): Row[] => Array.from({ length: count }, (_, id) => ({
    id,
    status: alternate ? "review" : "open",
    pressed: id === (alternate ? 1 : 0),
    style: alternate ? { color: "blue" } : { color: "red", marginLeft: "4px" },
  }));
  const frames = [buildRows(false), buildRows(true)];
  const data = store({
    state: { rows: frames[0]! },
    acts: ({ get, list, set }) => ({
      refresh(alternate: boolean) { set({ rows: frames[Number(alternate)]! }); },
      moveLastToFront() { list("rows").move(count - 1, 0); },
      removeFirst() { list("rows").remove(0); },
      markFirst() {
        const row = get("rows")[0]!;
        list("rows").replace(0, { ...row, status: "marked", pressed: false });
      },
    }),
  });
  const View = component(({ $, acts }, props: { connect(actions: Actions): void }) => {
    props.connect(acts);
    return $.rows.each((item) => jsxs("div", {
      "data-id": item.get().id,
      "data-status": item.status,
      status: item.status,
      title: item.status,
      style: item.style,
      children: [
        jsx("button", { type: "button", "aria-pressed": item.pressed, children: "Select" }),
        jsx("input", { "aria-label": "Draft" }),
        jsx("input", { type: "checkbox", checked: item.pressed }),
      ],
    }));
  }, [data]);
  return View;
}

const models = new Map(sizes.map((size) => [size, createModel(size)]));

export function mountAttributeFixture(count: Size, target: ParentNode) {
  const host = target.appendChild(document.createElement("div"));
  const app = createApp();
  const View = models.get(count)!;
  let actions!: Actions;
  let updates = 0;
  let source: unknown;
  const start = performance.now();
  const root = app.render(jsx(View, { connect: (next: Actions) => { actions = next; } }), host, {
    schedule: "manual",
    onCommit: (event) => {
      updates = event.updates;
      source = (event.contexts.at(-1) as { source?: unknown } | undefined)?.source;
    },
  });
  const mountedIn = performance.now() - start;
  return {
    host, actions, mountedIn,
    get updates() { return updates; },
    get source() { return source; },
    flush: root.flush,
    dispose() { app.dispose(); host.remove(); },
  };
}

export function validateAttributeFixture(target: ParentNode) {
  const fixture = mountAttributeFixture(10_000, target);
  const { host, actions, flush } = fixture;
  try {
    const first = host.firstElementChild!;
    const last = host.lastElementChild!;
    const draft = first.querySelector("input")!;
    const pressed = (row: Element) => row.querySelector("button")!.getAttribute("aria-pressed");
    if (host.childElementCount !== 10_000 || pressed(first) !== "true") {
      throw new Error("Incorrect initial attributes");
    }
    draft.focus();
    draft.value = "unsaved";

    actions.refresh(true);
    flush();
    for (const [index, row] of Array.from(host.children).entries()) {
      const { style } = row as HTMLElement;
      const checkbox = row.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      if (
        row.getAttribute("data-status") !== "review" ||
        row.getAttribute("status") !== "review" ||
        row.getAttribute("title") !== "review" ||
        pressed(row) !== String(index === 1) ||
        checkbox.checked !== (index === 1) ||
        style.color !== "blue" || style.marginLeft !== ""
      ) throw new Error("Incorrect refreshed row bindings");
    }

    actions.moveLastToFront();
    flush();
    if (host.firstElementChild !== last || host.children[1] !== first ||
        first.querySelector("input") !== draft || document.activeElement !== draft ||
        draft.value !== "unsaved") throw new Error("A row move lost identity, focus or the draft");

    actions.removeFirst();
    actions.markFirst();
    flush();
    if (host.children.length !== 9_999 || last.isConnected ||
        last.getAttribute("data-status") !== "review" || first.getAttribute("data-status") !== "marked" ||
        fixture.source !== "list.replace" || fixture.updates === 0) {
      throw new Error("Incorrect removed row cleanup or update provenance");
    }
  } finally {
    fixture.dispose();
  }
}

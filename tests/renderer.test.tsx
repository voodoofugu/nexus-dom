/** @jsxImportSource nexus-dom */
import { bind, createMutableLiveItem, createTrackedSelector } from "../src/live.js";
import { createDOMRenderer } from "../src/renderer.js";
import { render } from "../src/render.js";
import { createNexus } from "nexus-state";
import { createListHelpers } from "../src/list.js";
import { Owner } from "../src/owner.js";
import { describe, expect, it, vi } from "vitest";
import {
  createActs,
  createApp,
  ErrorBoundary,
  NexusDOMError,
  onCleanup,
  store,
  component,
  componentScope,
  type CommitEvent,
  type LiveItem,
  type ListController,
} from "nexus-dom";

describe("nexus-dom rendering model", () => {
  it("mounts an application in one call and disposes its root and stores", async () => {
    const cleanup = vi.fn();
    const counter = store({ state: { visible: false }, setup: () => cleanup });
    const Counter = component(({ $ }) => (
      <button onClick={() => $.visible.set(true)}>
        {$.visible.if(<strong>Ready</strong>, "Start")}
      </button>
    ), [counter]);
    const host = document.createElement("div");

    const app = createApp(<Counter />, host);
    const button = host.querySelector("button")!;
    expect(button.textContent).toBe("Start");
    button.click();
    await Promise.resolve();
    expect(button.querySelector("strong")?.textContent).toBe("Ready");

    app.dispose();
    expect(host.childNodes).toHaveLength(0);
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("disposes resolved stores when the first mount fails", () => {
    const cleanup = vi.fn();
    const failure = new Error("first mount failed");
    const data = store({ state: { label: "Ready" }, setup: () => cleanup });
    const Label = component(({ state }) => <p>{state.label}</p>, [data]);
    const Broken = () => { throw failure; };
    const host = document.createElement("div");

    expect(() => createApp(<><Label /><Broken /></>, host)).toThrow(failure);
    expect(host.childNodes).toHaveLength(0);
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("keeps declared store scope independent of JSX ancestry", () => {
    const titleStates = store({ state: { title: "Title" } });
    const subTitleStates = store({ state: { subtitle: "Subtitle" } });
    const SubTitle = component(({ state }) => {
      // @ts-expect-error A parent's descriptor does not widen this scope.
      const inherited = state.title;
      return <p>{state.subtitle}: {inherited ?? "missing"}</p>;
    }, [subTitleStates]);
    const SharedSubTitle = component(
      ({ state }) => <p>{state.subtitle}: {state.title}</p>,
      [subTitleStates, titleStates]
    );
    const Title = component(({ $, state }) => (
      <div>
        <h1>{state.title}</h1>
        <SubTitle />
        <SharedSubTitle />
        <button onClick={() => $.title.set("Updated")}>Rename</button>
      </div>
    ), [titleStates]);
    const app = createApp();
    const host = document.createElement("div");
    const root = app.render(<Title />, host, { schedule: "manual" });
    const subtitles = () => Array.from(host.querySelectorAll("p"), (node) => node.textContent);
    expect(subtitles()).toEqual(["Subtitle: missing", "Subtitle: Title"]);
    host.querySelector("button")!.click();
    root.flush();
    expect(subtitles()).toEqual(["Subtitle: missing", "Subtitle: Updated"]);
    app.dispose();
  });

  it("lazily resolves typed store views once per app", () => {
    let initializations = 0;
    const counter = store({
      state: { count: 1 },
      acts: ({ get, set, reset }) => {
        initializations++;
        return {
          increment() {
            set({ count: get("count") + 1 });
          },
          resetCount() {
            reset("count");
          },
        };
      },
    });
    const labels = store({ state: { label: "Count" } });
    let counterRuns = 0;
    const Counter = component(
      ({ state, $, acts }, { suffix }: { suffix?: string }) => {
        counterRuns++;
        return (
          <section>
            <button onClick={acts.increment}>
              {state.label}: {$.count}{suffix}
            </button>
            <button
              aria-label="Direct increment"
              onClick={() => $.count.set((count) => count + 1)}
            />
          </section>
        );
      },
      [counter, labels]
    );
    const Mirror = component(({ state }) => <output>{state.count}</output>, [counter]);
    const Reset = component(
      ({ acts }) => <button aria-label="Reset" onClick={acts.resetCount} />,
      [counter]
    );
    const App = component(() => (
      <main><Counter suffix="!" /><Mirror /><Reset /></main>
    ));
    const app = createApp();
    const host = document.createElement("div");

    expect(initializations).toBe(0);
    const root = app.render(<App />, host, { schedule: "manual" });
    expect(initializations).toBe(1);
    expect(host.textContent).toBe("Count: 1!1");
    expect(counterRuns).toBe(1);

    host.querySelector<HTMLButtonElement>('[aria-label="Direct increment"]')?.click();
    root.flush();
    expect(host.textContent).toBe("Count: 2!2");
    expect(counterRuns).toBe(1);

    host.querySelector("button")?.click();
    root.flush();
    expect(host.textContent).toBe("Count: 3!3");
    expect(initializations).toBe(1);
    expect(counterRuns).toBe(1);

    host.querySelector<HTMLButtonElement>('[aria-label="Reset"]')?.click();
    root.flush();
    expect(host.textContent).toBe("Count: 1!1");
    expect(counterRuns).toBe(1);

    const secondApp = createApp();
    const secondHost = document.createElement("div");
    secondApp.render(<Mirror />, secondHost);
    expect(secondHost.textContent).toBe("1");
    expect(initializations).toBe(2);
  });

  it("rejects store views outside an app and runtime key conflicts", () => {
    const left = store({ state: { value: 1 } });
    const right = store({ state: { value: 2 } });
    const Conflicted = (component as any)(
      ({ state }: any) => <p>{state.value}</p>,
      [left, right]
    );
    const Standalone = component(({ state }) => <p>{state.value}</p>, [left]);

    expect(() => render(<Standalone />, document.createElement("div"))).toThrowError(
      expect.objectContaining({ code: "STORE_VIEW_OUTSIDE_APP" })
    );
    expect(() =>
      createApp().render(<Conflicted />, document.createElement("div"))
    ).toThrowError(
      expect.objectContaining({ code: "STORE_DEPENDENCY_CONFLICT" })
    );
  });

  it("supports store action dependencies and disposes lazy setup", () => {
    const cleanup = vi.fn();
    const session = store({
      state: { currentUser: "Georg" },
      acts: ({ set }) => ({
        renameUser(currentUser: string) {
          set({ currentUser });
        },
      }),
    });
    const issues = store(
      {
        state: { assignee: "Unassigned" },
        acts: ({ set, dependencies }) => ({
          assignCurrentUser() {
            set({ assignee: dependencies.get("currentUser") });
          },
        }),
        setup() {
          return cleanup;
        },
      },
      [session]
    );
    const Panel = component(
      ({ state, acts }) => (
        <button onClick={acts.assignCurrentUser}>
          {state.currentUser}: {state.assignee}
        </button>
      ),
      [session, issues]
    );
    const app = createApp();
    const host = document.createElement("div");
    const root = app.render(<Panel />, host, { schedule: "manual" });

    expect(host.textContent).toBe("Georg: Unassigned");
    host.querySelector("button")?.click();
    root.flush();
    expect(host.textContent).toBe("Georg: Georg");
    expect(cleanup).not.toHaveBeenCalled();

    app.dispose();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("coalesces synchronous cross-store actions into one view pass", () => {
    const profile = store({
      state: { name: "Georg" },
      acts: ({ set }) => ({
        rename(name: string) {
          set({ name });
        },
      }),
    });
    const task = store(
      {
        state: { done: false },
        acts: ({ set, dependencies }) => ({
          completeAs(name: string) {
            dependencies.acts.rename(name);
            set({ done: true });
          },
        }),
      },
      [profile]
    );
    let runs = 0;
    const Panel = component(
      ({ state, acts }) => {
        runs++;
        return (
          <button onClick={() => acts.completeAs("Ada")}>
            {state.name}: {String(state.done)}
          </button>
        );
      },
      [profile, task]
    );
    const commits = vi.fn();
    const host = document.createElement("div");
    const root = createApp().render(<Panel />, host, {
      schedule: "manual",
      onCommit: commits,
    });

    host.querySelector("button")!.click();
    expect(host.textContent).toBe("Georg: false");
    root.flush();

    expect(host.textContent).toBe("Ada: true");
    expect(runs).toBe(2);
    expect(commits).toHaveBeenCalledOnce();
    expect(commits.mock.calls[0]![0]).toMatchObject({
      updates: 1,
      contexts: [{ source: "completeAs" }],
    });
  });

  it("rejects cyclic store dependencies", () => {
    const leftDependencies: any[] = [];
    const left = store({ state: { left: true } }, leftDependencies);
    const right = store({ state: { right: true } }, [left]);
    leftDependencies.push(right);
    const Cyclic = component(({ state }) => <p>{String(state.left)}</p>, [left]);

    expect(() =>
      createApp().render(<Cyclic />, document.createElement("div"))
    ).toThrowError(
      expect.objectContaining({ code: "STORE_DEPENDENCY_CYCLE" })
    );
  });

  it("cleans partial store setup when initialization fails", () => {
    const cleanup = vi.fn();
    const broken = store({
      state: { ready: false },
      setup({ onCleanup }) {
        onCleanup(cleanup);
        throw new Error("setup failed");
      },
    });
    const Broken = component(({ state }) => <p>{String(state.ready)}</p>, [broken]);

    expect(() =>
      createApp().render(<Broken />, document.createElement("div"))
    ).toThrow("setup failed");
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("creates stable prefixed ids for component instances", () => {
    const values = store({
      state: { value: 1 },
      acts: ({ set }) => ({ setValue(value: number) { set({ value }); } }),
    });
    const Field = component(
      ({ id, state }, { name }: { name: string }) => {
        return <label for={id}>{name}<input id={id} value={state.value} /></label>;
      },
      [values]
    );
    const App = component(() => <main><Field name="First" /><Field name="Second" /></main>);
    const app = createApp();
    const host = document.createElement("div");
    const root = app.render(<App />, host, { schedule: "manual", idPrefix: "account" });
    const before = Array.from(host.querySelectorAll("input"), (input) => input.id);

    expect(before).toHaveLength(2);
    expect(new Set(before).size).toBe(2);
    expect(before.every((id) => /^nxs-[A-Za-z0-9]{7}$/.test(id))).toBe(true);
    // Update through the writable binding path used by the public component scope.
    const Increment = component(({ $ }) => <button onClick={() => $.value.set(2)} />, [values]);
    const controlHost = document.createElement("div");
    const control = app.render(<Increment />, controlHost, { schedule: "manual" });
    controlHost.querySelector("button")?.click();
    control.flush();
    root.flush();

    expect(Array.from(host.querySelectorAll("input"), (input) => input.id)).toEqual(before);
  });

  it("generates a scoped component ID only when it is first read", () => {
    const generateId = vi.spyOn(Owner.prototype, "id");
    const app = createApp();
    try {
      const flags = store({ state: { showId: false, count: 0 } });
      const scoped = componentScope({ flags });
      const Counter = scoped((scope) => (
        <button
          id={scope.state.flags.showId ? scope.id : undefined}
          onClick={() => {
            scope.$.flags.showId.set(true);
            scope.$.flags.count.set((count) => count + 1);
          }}
        >
          {scope.state.flags.count}
        </button>
      ));
      const host = document.createElement("div");
      const root = app.render(<Counter />, host, { schedule: "manual" });
      const button = host.querySelector("button")!;
      expect(generateId).not.toHaveBeenCalled();

      button.click();
      root.flush();
      const firstId = button.id;
      expect(firstId).toMatch(/^nxs-[A-Za-z0-9]{7}$/);

      button.click();
      root.flush();
      expect(button.textContent).toBe("2");
      expect(button.id).toBe(firstId);
      expect(generateId).toHaveBeenCalledOnce();
    } finally {
      app.dispose();
      generateId.mockRestore();
    }
  });

  it("preserves component ids through keyed moves", () => {
    const items = store({
      state: { items: [{ id: 1 }, { id: 2 }, { id: 3 }] },
      acts: ({ list }) => ({ reverse() { list("items").reverse(); } }),
    });
    const Row = component(
      ({ id }, { itemId }: { itemId: number }) =>
        <li id={id} data-item={itemId}>{itemId}</li>
    );
    const List = component(
      ({ $, acts }) => (
        <section>
          <button onClick={acts.reverse}>Reverse</button>
          <ul>{$.items.each(($item) => <Row itemId={$item.id.get()} />)}</ul>
        </section>
      ),
      [items]
    );
    const app = createApp();
    const host = document.createElement("div");
    const root = app.render(<List />, host, { schedule: "manual", idPrefix: "list" });
    const before = new Map(
      Array.from(host.querySelectorAll("li"), (row) => [row.dataset.item, row.id])
    );

    host.querySelector("button")?.click();
    root.flush();

    expect(Array.from(host.querySelectorAll("li"), (row) => row.dataset.item)).toEqual(["3", "2", "1"]);
    expect(Array.from(host.querySelectorAll("li"), (row) => row.id)).toEqual([
      before.get("3"), before.get("2"), before.get("1"),
    ]);
  });

  it("shares reactive state and non-reactive refs through a store", () => {
    const reportRef = vi.fn();
    const model = store({
      state: { count: 0 },
      refs: { runtimeCount: 0 },
      acts: ({ get, set, refs }) => ({
        increment() {
          refs.runtimeCount.current++;
          reportRef(refs.runtimeCount.current);
          set({ count: get("count") + 1 });
        },
      }),
    });
    const Counter = component(({ $, acts, refs }) => (
      <p>
        <button onClick={() => { refs.runtimeCount.current = 10; }}>Set ref</button>
        <button onClick={acts.increment}>Increment</button>
        <output>{$.count}</output>
      </p>
    ), [model]);
    const host = document.createElement("div");
    const commits = vi.fn();
    const app = createApp();
    const root = app.render(<Counter />, host, {
      schedule: "manual",
      onCommit: commits,
    });
    const [setRef, increment] = host.querySelectorAll("button");

    setRef!.click();
    root.flush();
    expect(host.querySelector("output")?.textContent).toBe("0");
    expect(commits).not.toHaveBeenCalled();

    increment!.click();
    root.flush();
    expect(host.querySelector("output")?.textContent).toBe("1");
    expect(reportRef).toHaveBeenCalledWith(11);
    app.dispose();
  });

  it("tracks ordinary component reads and updates its subscriptions", () => {
    const initial = { useCount: true, count: 1, label: "Ready", unrelated: 0 };
    let update = (_value: Partial<typeof initial>) => {};
    const model = store({
      state: initial,
      refs: { marker: "runtime" },
      acts: ({ get, set }) => ({
        increment() {
          set({ count: get("count") + 1 });
        },
      }),
      setup({ nexus }) {
        update = (value) => nexus.set(value);
      },
    });
    const app = createApp();
    const host = document.createElement("div");
    let runs = 0;
    const scopes = vi.fn();
    const Panel = component(({ state, $, acts, refs }) => {
      runs++;
      scopes($, acts, refs);
      return (
        <button onClick={acts.increment} data-marker={refs.marker.current}>
          {state.useCount ? state.count : state.label}
        </button>
      );
    }, [model]);
    const root = app.render(<Panel />, host, { schedule: "manual" });

    expect(runs).toBe(1);
    expect(host.textContent).toBe("1");
    expect(host.querySelector("button")?.dataset.marker).toBe("runtime");

    update({ unrelated: 1 });
    root.flush();
    expect(runs).toBe(1);

    host.querySelector("button")?.click();
    root.flush();
    expect(runs).toBe(2);
    expect(host.textContent).toBe("2");
    for (const [index, value] of scopes.mock.calls[0]!.entries()) {
      expect(scopes.mock.calls[1]![index]).toBe(value);
    }

    update({ useCount: false });
    update({ label: "Latest" });
    root.flush();
    expect(runs).toBe(3);
    expect(host.textContent).toBe("Latest");

    update({ count: 3 });
    root.flush();
    expect(runs).toBe(3);

    update({ label: "Updated" });
    root.flush();
    expect(runs).toBe(4);
    expect(host.textContent).toBe("Updated");
  });

  it("routes tracked view update errors through the surrounding boundary", () => {
    let fail = () => {};
    const model = store({
      state: { broken: false },
      setup({ nexus }) { fail = () => nexus.set({ broken: true }); },
    });
    const Panel = component(({ state }) => {
      if (state.broken) throw new Error("broken view");
      return <strong>Working</strong>;
    }, [model]);
    const app = createApp();
    const host = document.createElement("div");
    const root = app.render(
      <ErrorBoundary fallback={<p role="alert">View failed</p>}>
        <Panel />
      </ErrorBoundary>,
      host,
      { schedule: "manual" }
    );

    fail();
    root.flush();

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "View failed"
    );
    expect(host.querySelector("strong")).toBeNull();
  });

  it("locally reconciles stable view elements, events and refs", () => {
    const initialRefs = {
      button: null as HTMLButtonElement | null,
      input: null as HTMLInputElement | null,
    };
    let readRefs = () => initialRefs;
    let activate = () => {};
    const model = store({
      state: { selected: 1, active: false },
      refs: initialRefs,
      setup({ nexus, refs }) {
        readRefs = () => ({ button: refs.button.current, input: refs.input.current });
        activate = () => nexus.set({ selected: 2, active: true });
      },
    });
    const app = createApp();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const selections: number[] = [];
    const Panel = component(({ state, refs }) => (
      <section class={state.active ? "active" : "idle"}>
        <input ref={refs.input} value={`Value ${state.selected}`} />
        <button
          data-selected={state.selected}
          ref={(node) => (refs.button.current = node as HTMLButtonElement | null)}
          onClick={() => selections.push(state.selected)}
        >
          {state.selected}
        </button>
      </section>
    ), [model]);
    const root = app.render(<Panel />, host, { schedule: "manual" });
    const section = host.querySelector("section");
    const input = host.querySelector("input");
    const first = host.querySelector("button");

    expect(readRefs().button).toBe(first);
    expect(readRefs().input).toBe(input);
    input?.focus();

    activate();
    root.flush();

    const second = host.querySelector("button");
    expect(host.querySelector("section")).toBe(section);
    expect(host.querySelector("input")).toBe(input);
    expect(second).toBe(first);
    expect(readRefs().button).toBe(second);
    expect(readRefs().input).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input?.value).toBe("Value 2");
    expect(section?.className).toBe("active");
    expect(second?.dataset.selected).toBe("2");
    expect(second?.textContent).toBe("2");

    second?.click();
    expect(selections).toEqual([2]);
    root.dispose();
    expect(readRefs()).toEqual(initialRefs);
    host.remove();
  });

  it("replaces a tracked view when its local shape or key changes", () => {
    const initial = { expanded: false, version: 1 };
    let update = (_value: Partial<typeof initial>) => {};
    const model = store({
      state: initial,
      setup({ nexus }) { update = (value) => nexus.set(value); },
    });
    const app = createApp();
    const host = document.createElement("div");
    const Panel = component(({ state }) => (
      <section key={state.version}>
        <strong>Stable root</strong>
        {state.expanded ? <span>Extra</span> : null}
      </section>
    ), [model]);
    const root = app.render(<Panel />, host, { schedule: "manual" });
    const collapsed = host.querySelector("section");

    update({ expanded: true });
    root.flush();
    const expanded = host.querySelector("section");

    expect(expanded).not.toBe(collapsed);
    expect(expanded?.textContent).toBe("Stable rootExtra");

    update({ version: 2 });
    root.flush();

    expect(host.querySelector("section")).not.toBe(expanded);
  });

  it("disposes every app root and setup resource", () => {
    const cleanup = vi.fn();
    const app = createApp();
    app.onCleanup(cleanup);
    const firstHost = document.createElement("div");
    const secondHost = document.createElement("div");
    app.render(<p>First</p>, firstHost);
    app.render(<p>Second</p>, secondHost);

    app.dispose();

    expect(firstHost.childNodes).toHaveLength(0);
    expect(secondHost.childNodes).toHaveLength(0);
    expect(cleanup).toHaveBeenCalledOnce();
    let thrown: unknown;
    try {
      app.render(<p />, firstHost);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(NexusDOMError);
    expect(thrown).toMatchObject({ code: "APP_DISPOSED", name: "nexus-dom" });
    expect(String(thrown)).toBe(
      "nexus-dom: [APP_DISPOSED]\n" +
        "Cannot render a disposed app. app.dispose() has already run."
    );
  });

  it("applies typed list operations without rescanning every key", () => {
    const app = createApp();
    let keyCalls = 0;
    const task = (id: number, label: string) => ({
      get id() {
        keyCalls++;
        return id;
      },
      label,
    });
    const items = [task(1, "First"), task(2, "Second"), task(3, "Third")];
    let tasks!: ListController<(typeof items)[number]>;
    const model = store({
      state: { items },
      acts: ({ list }) => ({ tasks: list("items") }),
      setup({ acts, nexus }) {
        tasks = acts.tasks;
        nexus.set({ items });
      },
    });
    const host = document.createElement("div");
    const commits: CommitEvent<{ source: string }>[] = [];
    const List = component(({ $ }) => (
      <ul>
        {$.items.each((item) => <li data-label={item.label}>{item.label}</li>)}
      </ul>
    ), [model]);
    const root = app.render(
      <List />,
      host,
      {
        schedule: "manual",
        onCommit: (event) => commits.push(event),
      }
    );
    const thirdNode = host.querySelector('[data-label="Third"]');
    keyCalls = 0;

    tasks.move(2, 0);
    root.flush();

    expect(keyCalls).toBe(1);
    expect(host.querySelector("li")).toBe(thirdNode);
    expect(commits.at(-1)?.contexts.at(-1)?.source).toBe("list.move");

    keyCalls = 0;
    tasks.append(task(4, "Fourth"));
    root.flush();
    expect(keyCalls).toBe(1);
    expect(host.querySelector('[data-label="Fourth"]')?.textContent).toBe("Fourth");

    const firstNode = host.querySelector('[data-label="First"]');
    keyCalls = 0;
    tasks.batch((items) => {
      items.move(3, 0);
      items.replace(2, task(1, "First updated"));
      items.remove(3);
    });
    root.flush();

    expect(keyCalls).toBe(1);
    expect(host.querySelector('[data-label="First updated"]')).toBe(firstNode);
    expect(firstNode?.textContent).toBe("First updated");
    expect(
      Array.from(host.querySelectorAll("li"), (item) => item.dataset.label)
    ).toEqual(["Fourth", "Third", "First updated"]);
    const batchContext = commits.at(-1)?.contexts.at(-1) as
      | { source: string; meta?: Record<string, any> }
      | undefined;
    expect(batchContext?.source).toBe("list.batch");
    expect(batchContext?.meta?.nexusDOM.list.id).toEqual(expect.any(Number));
    expect(batchContext?.meta?.nexusDOM.list.operations).toHaveLength(3);
  });

  it("reconciles the final list when an action only carries its last operation", () => {
    const model = store({
      state: { items: ["A", "B", "C", "D"].map((id) => ({ id })) },
      acts: ({ list, set, get }) => ({
        moveTwice() {
          const items = list("items");
          items.move(0, 1);
          items.move(2, 3);
        },
        moveAndSet() {
          list("items").move(0, 1);
          set({ items: [...get("items")].reverse() });
        },
      }),
    });
    const List = component(({ $, acts }) => (
      <>
        <button onClick={acts.moveTwice}>Move</button>
        <button onClick={acts.moveAndSet}>Set</button>
        {$.items.each((item) => <p>{item.id}</p>)}
      </>
    ), [model]);
    const host = document.createElement("div");
    const root = createApp().render(<List />, host, { schedule: "manual" });
    const rows = [...host.querySelectorAll("p")];
    const [move, set] = host.querySelectorAll("button");

    move!.click();
    root.flush();
    expect([...host.querySelectorAll("p")]).toEqual([rows[1], rows[0], rows[3], rows[2]]);

    set!.click();
    root.flush();
    expect([...host.querySelectorAll("p")]).toEqual([rows[2], rows[3], rows[1], rows[0]]);
    root.dispose();
  });

  it.each([false, true])("preserves keyed input on a tracked rerender (nested: %s)", (nested) => {
    const model = store({
      state: { items: [{ id: 1, title: "A" }, { id: 2, title: "B" }], note: "Initial" },
      acts: ({ list, set }) => ({
        move() {
          list("items").move(1, 0);
          set({ note: "Updated" });
        },
      }),
    });
    const readNote = vi.fn();
    const Board = component(({ $, state, acts }) => {
      const note = state.note;
      const rows = $.items.each((item) => (
        <label data-id={item.id}>
          {item.title}<input />
          <button onClick={() => readNote(note)}>Read note</button>
        </label>
      ));
      return <>
        <button onClick={acts.move}>Move</button>
        <output>{state.items.length}</output>
        {nested ? <section>{rows}</section> : rows}
        <aside>{note}</aside>
      </>;
    }, [model]);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp();
    try {
      const root = app.render(<Board />, host, { schedule: "manual" });
      const input = host.querySelector("input")!;
      input.value = "Draft";
      input.focus();
      host.querySelector("button")!.click();
      root.flush();
      expect([...host.querySelectorAll("label")].map((row) => row.dataset.id)).toEqual(["2", "1"]);
      expect(host.querySelector('[data-id="1"] input')).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Draft");
      host.querySelector<HTMLButtonElement>('[data-id="1"] button')!.click();
      expect(readNote).toHaveBeenCalledWith("Updated");
      expect(host.querySelector("aside")?.textContent).toBe("Updated");
    } finally {
      app.dispose();
      host.remove();
    }
  });

  it("preserves draft input when a tracked component recreates its filtered selector", () => {
    const model = store({
      state: { query: "", items: [{ id: 1, label: "Review" }, { id: 2, label: "Publish" }] },
      acts: ({ set }) => ({
        narrow: () => set({ query: "Review" }),
        clear: () => set({ query: "" }),
        update: (label: string) => set({ items: [{ id: 1, label }, { id: 2, label: "Publish" }] }),
      }),
    });
    const View = component(({ state, select, acts }) => {
      const query = state.model.query;
      const filtered = select(({ model }) => model.items.filter((item) => item.label.includes(query)));
      return <>
        <button onClick={acts.model.narrow}>Filter</button>
        <button onClick={() => acts.model.update(query ? "Review final draft" : "Review draft")}>
          Update
        </button>
        <button onClick={acts.model.clear}>Clear filter</button>
        <ol>{filtered.each((item) => <li>{item.label}<input /></li>)}</ol>
      </>;
    }, { model });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const app = createApp();
    try {
      const root = app.render(<View />, host, { schedule: "manual" });
      const input = host.querySelector("input")!;
      input.focus();
      input.value = "Draft";
      const [filter, update, clear] = host.querySelectorAll("button");
      const [review, publish] = host.querySelectorAll("li");
      update!.click();
      root.flush();
      expect(review!.textContent).toBe("Review draft");
      expect(host.querySelectorAll("li")[0]).toBe(review);
      expect(host.querySelectorAll("li")[1]).toBe(publish);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Draft");

      filter!.click();
      root.flush();
      expect(host.querySelectorAll("li")).toHaveLength(1);
      expect(host.querySelector("li")).toBe(review);
      expect(host.querySelector("input")).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Draft");

      update!.click();
      root.flush();
      expect(review!.textContent).toBe("Review final draft");

      clear!.click();
      root.flush();
      expect(Array.from(host.querySelectorAll("li"), (row) => row.textContent)).toEqual([
        "Review final draft", "Publish",
      ]);
      expect(host.querySelector("li")).toBe(review);
      expect(host.querySelector("input")).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("Draft");
    } finally {
      app.dispose();
      host.remove();
    }
  });

  it("reports both slices when they declare the same store action", () => {
    type State = { count: number };
    type Actions = { save(): void };
    const first = createActs<State, Actions>(() => ({ save() {} }));
    const second = createActs<State, Actions>(() => ({ save() {} }));
    const model = store({ state: { count: 0 }, acts: [first, second] });
    const View = component(({ state }) => <p>{state.count}</p>, [model]);
    const host = document.createElement("div");
    expect(() => createApp(<View />, host)).toThrow(expect.objectContaining({
      code: "DUPLICATE_ACTION",
      message: expect.stringContaining('Action "save" appears in slices 1 and 2'),
    }));
    expect(host.childNodes).toHaveLength(0);
  });

  it.each(["map", "select", "each"] as const)("handles %s computation errors in an owned view", (mode) => {
    let write!: (count: number) => void;
    const model = store({
      state: { count: 0 },
      setup({ $ }) {
        write = (count) => $.count.set(count);
      },
    });
    const failure = new Error("Bad calculation");
    const checkValue = (count: number) => {
      if (count === 1) throw failure;
      return count;
    };
    const Broken = component(({ $, select }) => {
      if (mode === "map") return <p>{$.count.map(checkValue)}</p>;
      if (mode === "select") return <p>{select(({ count }) => checkValue(count))}</p>;
      return $.count.map((count) => [checkValue(count)]).each((item) => <p>{item}</p>);
    }, [model]);
    const Sibling = component(({ $ }) => <output>{$.count}</output>, [model]);
    const host = document.createElement("div");
    const seen = vi.fn();
    const app = createApp();
    const root = app.render(<>
      <ErrorBoundary fallback={(error, reset) => {
        seen(error);
        return <button onClick={reset}>Reset</button>;
      }}><Broken /></ErrorBoundary>
      <Sibling />
    </>, host, { schedule: "manual" });
    expect(() => write(1)).not.toThrow();
    root.flush();
    expect(seen).toHaveBeenCalledWith(failure);
    expect(host.querySelector("output")?.textContent).toBe("1");
    write(2);
    host.querySelector("button")!.click();
    root.flush();
    expect(host.querySelector("p")?.textContent).toBe("2");
    app.dispose();
  });

  it("reads the current list draft and reports a conflicting store write", () => {
    const model = createNexus({ state: { items: ["A", "B", "C", "D"] } });
    const { list } = createListHelpers(model.get, model.set);
    const items = list("items");
    items.batch((draft, getItems) => {
      draft.remove(0);
      expect(model.get("items")).toEqual(["A", "B", "C", "D"]);
      draft.move(getItems().indexOf("C"), 0);
    });
    expect(model.get("items")).toEqual(["C", "B", "D"]);
    expect(() => items.batch((draft) => {
      draft.remove(0);
      model.set({ items: ["New"] });
    })).toThrow(expect.objectContaining({ code: "LIST_BATCH_CONFLICT" }));
    expect(model.get("items")).toEqual(["New"]);
    expect(() => list("missing" as "items").append("B")).toThrow(expect.objectContaining({
      code: "INVALID_LIST_FIELD",
      message: expect.stringContaining('"missing" must be an array'),
    }));
  });

  it("commits sibling bindings before reporting an unhandled computation error", () => {
    const model = createNexus({ state: { count: 0 } });
    const $ = bind(model);
    const failure = new Error("Bad calculation");
    const calculated = $.count.map((count) => {
      if (count === 1) throw failure;
      return count;
    });
    const host = document.createElement("div");
    const root = render(<><p>{calculated}</p><output>{$.count}</output></>, host, { schedule: "manual" });
    expect(() => model.set({ count: 1 })).not.toThrow();
    expect(() => root.flush()).toThrow(failure);
    expect(host.querySelector("output")?.textContent).toBe("1");
    model.set({ count: 2 });
    root.flush();
    expect(host.querySelector("p")?.textContent).toBe("2");
    root.dispose();
  });

  it("binds a store field named $select independently of select()", () => {
    const model = store({ state: { $select: 7 } });
    const Count = component(({ $, select }) => (
      <><span>{$.$select}</span><output>{select((state) => state.$select * 2)}</output></>
    ), [model]);
    const host = document.createElement("div");
    const app = createApp(<Count />, host);
    expect(host.textContent).toBe("714");
    app.dispose();
  });

  it("reads current state in handlers without subscribing a component that only reads on click", () => {
    const model = store({ state: { count: 0 } });
    const report = vi.fn();
    let readerRenders = 0;
    const Reader = component(({ state }) => {
      readerRenders++;
      return <button onClick={() => report(state.count)}>Read</button>;
    }, [model]);
    const Tracked = component(({ state }) => {
      const count = state.count;
      return <button onClick={() => report(count)}>{count}</button>;
    }, [model]);
    const Counter = component(({ $ }) => (
      <button onClick={() => $.count.set((count) => count + 1)}>{$.count}</button>
    ), [model]);
    const host = document.createElement("div");
    const root = createApp().render(<><Reader /><Tracked /><Counter /></>, host, {
      schedule: "manual",
    });
    const [reader, tracked, counter] = host.querySelectorAll("button");

    counter!.click();
    expect(tracked!.textContent).toBe("0");
    reader!.click();
    root.flush();
    tracked!.click();
    expect(report.mock.calls).toEqual([[1], [1]]);
    expect(tracked!.textContent).toBe("1");
    expect(readerRenders).toBe(1);
    root.dispose();
  });

  it("reads named state after await without changing render dependencies", async () => {
    const counter = store({ state: { count: 0 } });
    const text = store({ state: { label: "Read" } });
    const report = vi.fn();
    const render = vi.fn();
    const Reader = component(({ state, $ }) => {
      render();
      return (
        <button onClick={async () => {
          report(state.counter.count);
          $.counter.count.set((count) => count + 1);
          await Promise.resolve();
          report(state.counter.count);
        }}>{state.text.label}</button>
      );
    }, { counter, text });
    const host = document.createElement("div");
    const root = createApp().render(<Reader />, host, { schedule: "manual" });
    host.querySelector("button")!.click();
    await Promise.resolve();
    host.querySelector("button")!.click();
    await Promise.resolve();
    root.flush();
    expect(report.mock.calls).toEqual([[0], [1], [1], [2]]);
    expect(render).toHaveBeenCalledOnce();
    root.dispose();
  });

  it("updates a row's conditional markup when the live field changes", () => {
    const model = store({ state: { tasks: [
      { id: 1, title: "Review", done: true },
      { id: 2, title: "Publish", done: false },
    ] } });
    const Tasks = component(({ $ }) => (
      <>
        <button onClick={() => $.tasks.set((tasks) => tasks.map((task) =>
          task.id === 1 ? { ...task, done: false } : task
        ))}>Reopen</button>
        <ul>{$.tasks.each((task) => task.done.if(null, <li>{task.title}</li>))}</ul>
      </>
    ), [model]);
    const host = document.createElement("div");
    const root = createApp().render(<Tasks />, host, { schedule: "manual" });
    const publish = host.querySelector("li");
    expect(publish?.textContent).toBe("Publish");
    host.querySelector("button")!.click();
    root.flush();
    expect([...host.querySelectorAll("li")].map((row) => row.textContent)).toEqual(["Review", "Publish"]);
    expect(host.querySelector("li:last-of-type")).toBe(publish);
    root.dispose();
  });

  it("types nested render state as readonly and list batch callbacks as synchronous", () => {
    const model = store({
      state: { items: [{ title: "First" }] },
      acts: ({ list }) => ({
        append() {
          const items = list("items");
          if (false) {
            // @ts-expect-error Asynchronous callbacks cannot share a list batch.
            items.batch(async () => {});
          }
          items.batch((batch) => batch.append({ title: "Second" }));
        },
      }),
    });
    const Flat = component(({ state }) => {
      if (false) {
        // @ts-expect-error Render snapshots expose readonly nested fields.
        state.items[0]!.title = "Updated";
      }
      return <p>{state.items.length}</p>;
    }, [model]);
    const Named = component(({ state, acts }) => {
      if (false) {
        // @ts-expect-error Named render snapshots expose readonly arrays.
        state.model.items.push({ title: "Updated" });
      }
      return <button onClick={acts.model.append}>{state.model.items.length}</button>;
    }, { model });
    const host = document.createElement("div");
    const root = createApp().render(<><Flat /><Named /></>, host, { schedule: "manual" });
    host.querySelector("button")!.click();
    root.flush();
    expect(host.textContent).toBe("22");
    root.dispose();
  });

  it("finishes keyed, root, app and store cleanup before reporting a failure", () => {
    const failure = new Error("row cleanup failed");
    const cleanup = vi.fn<(name: string) => void>();
    const model = store({
      state: { items: ["first"] },
      acts: ({ list }) => ({ append: () => list("items").append("second") }),
      setup({ onCleanup }) {
        onCleanup(() => cleanup("setup"));
      },
      mount: () => () => cleanup("mount"),
    });
    const Row = ({ name }: { name: string }) => {
      onCleanup(() => cleanup(name));
      if (name === "first") onCleanup(() => { throw failure; });
      return <p>{name}</p>;
    };
    const List = component(({ $, acts }) => (
      <>
        <button onClick={acts.append}>Append</button>
        {$.items.each((item) => <Row name={item.get()} />)}
      </>
    ), [model]);
    const app = createApp();
    const host = document.createElement("div");
    const otherHost = document.createElement("div");
    app.onCleanup(() => cleanup("app"));
    const root = app.render(<List />, host, { schedule: "manual" });
    app.render(<p>Other root</p>, otherHost);
    host.querySelector("button")!.click();
    root.flush();
    expect(host.querySelectorAll("p")).toHaveLength(2);

    expect(() => app.dispose()).toThrow(failure);
    expect(cleanup.mock.calls.flat()).toEqual(["first", "second", "app", "mount", "setup"]);
    expect(host.childNodes).toHaveLength(0);
    expect(otherHost.childNodes).toHaveLength(0);
    expect(() => app.dispose()).not.toThrow();
    expect(cleanup).toHaveBeenCalledTimes(5);
  });

  it("keeps cached fields across wider rows and detaches direct DOM listeners", () => {
    const initial = {
      title: "Original", owner: "Ada", status: "Open", priority: "High", note: "None",
    };
    const { live, controller } = createMutableLiveItem<typeof initial, unknown>(initial, new Owner());
    const title = live.title;
    const fields = [live.owner, live.status, live.priority, live.note, live.title];
    expect(live.title).toBe(title);
    expect(live.$field("title")).toBe(title);

    const observe = vi.fn();
    const stop = title.subscribe(observe);
    const host = document.createElement("div");
    const onCommit = vi.fn();
    const root = render(<p>{fields}</p>, host, { schedule: "manual", onCommit });
    const paragraph = host.firstElementChild!;
    controller.set({ ...initial, title: "Rendered", note: "Added" });
    root.flush();
    expect(paragraph.textContent).toBe("AdaOpenHighAddedRendered");

    controller.set({ ...initial, title: "Queued" });
    root.dispose();
    controller.set({ ...initial, title: "After disposal" });
    root.flush();
    expect(paragraph.textContent).toBe("AdaOpenHighAddedRendered");
    expect(onCommit).toHaveBeenCalledOnce();
    expect(observe.mock.calls.map(([value]) => value)).toEqual([
      "Rendered", "Queued", "After disposal",
    ]);
    stop();
    controller.set({ ...initial, title: "After unsubscribe" });
    expect(observe).toHaveBeenCalledTimes(3);
  });

  it("dispatches row and changed-field subscriptions independently", () => {
    const app = createApp();
    const nexus = createNexus({
      state: { items: [{ id: 1, label: "First" }] },
    });
    const $ = bind(nexus);
    const { list } = createListHelpers(nexus.get, nexus.set);
    const host = document.createElement("div");
    const rowListener = vi.fn();
    const idListener = vi.fn();
    const labelListener = vi.fn();

    function Subscribed({ item }: { item: LiveItem<{ id: number; label: string }> }) {
      onCleanup(item.subscribe(rowListener));
      onCleanup(item.id.subscribe(idListener));
      onCleanup(item.label.subscribe(labelListener));
      return <span>{item.label}</span>;
    }

    const root = app.render(
      $.items.each(
        ($item) => <Subscribed item={$item} />
      ),
      host,
      { schedule: "manual" }
    );

    list("items").replace(0, { id: 1, label: "Updated" });
    root.flush();

    expect(rowListener).toHaveBeenCalledOnce();
    expect(idListener).not.toHaveBeenCalled();
    expect(labelListener).toHaveBeenCalledOnce();
    expect(host.textContent).toBe("Updated");
  });

  it("reports direct row text errors and cancels both writes on reentrant disposal", () => {
    const { live, controller } = createMutableLiveItem<{ label: unknown }, unknown>(
      { label: "initial" },
      new Owner()
    );
    const host = document.createElement("div");
    const onError = vi.fn();
    const root = render(<p>{live.label}<em>{live.label}</em></p>, host, {
      schedule: "manual",
      onError,
    });
    const paragraph = host.firstElementChild!;
    try {
      const failure = new Error("Text conversion failed");
      controller.set({ label: { toString() { throw failure; } } });
      root.flush();
      expect(onError.mock.calls).toEqual([[failure], [failure]]);
      expect(paragraph.textContent).toBe("initialinitial");

      controller.set({ label: "recovered" });
      root.flush();
      expect(paragraph.textContent).toBe("recoveredrecovered");

      const stop = live.label.subscribe(() => root.dispose());
      try {
        controller.set({ label: "queued" });
        root.flush();
        expect(paragraph.textContent).toBe("recoveredrecovered");
        expect(host.childNodes).toHaveLength(0);
      } finally {
        stop();
      }
    } finally {
      root.dispose();
    }
  });

  it("uses a longest increasing subsequence to minimize keyed moves", () => {
    const store = createNexus({
      state: {
        items: [
          { id: 1 },
          { id: 2 },
          { id: 3 },
          { id: 4 },
        ],
      },
    });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    renderer.mount(
      <ul>
        {$.items.each(
          ($item) => <li data-id={$item.id}>{$item.id}</li>
        )}
      </ul>,
      host
    );
    const list = host.querySelector("ul")!;
    const insertBefore = vi.spyOn(list, "insertBefore");
    const current = store.get("items");

    store.set({ items: [current[3]!, ...current.slice(0, 3)] });
    renderer.flush();

    expect(insertBefore).toHaveBeenCalledOnce();
    expect(
      Array.from(list.querySelectorAll("li"), (item) => item.dataset.id)
    ).toEqual(["4", "1", "2", "3"]);
  });

  it("returns one stable binding for the same Nexus store", () => {
    const store = createNexus({ state: { count: 0 } });

    const first = bind(store);
    const second = bind(store);

    expect(second).toBe(first);
    expect(second.count).toBe(first.count);
  });

  it("mounts through the public render facade", () => {
    const store = createNexus({ state: { count: 0 } });
    const $ = bind(store);
    const host = document.createElement("div");
    host.id = "render-facade-test";
    document.body.appendChild(host);

    const root = render(<p>{$.count}</p>, "#render-facade-test", {
      schedule: "manual",
    });
    store.set({ count: 1 });
    root.flush();

    expect(host.textContent).toBe("1");
    root.dispose();
    host.remove();
  });

  it("updates one text binding without executing the component again", () => {
    const counter = createNexus({
      state: { count: 0 },
      acts: (get, set) => ({
        increment() {
          set({ count: get("count") + 1 });
        },
      }),
    });
    const $ = bind(counter);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    let componentRuns = 0;

    function Counter() {
      componentRuns++;
      return (
        <button onClick={counter.acts.increment}>Clicks: {$.count}</button>
      );
    }

    renderer.mount(<Counter />, host);
    const button = host.querySelector("button")!;

    expect(button.textContent).toBe("Clicks: 0");
    button.click();
    renderer.flush();

    expect(button.textContent).toBe("Clicks: 1");
    expect(host.querySelector("button")).toBe(button);
    expect(componentRuns).toBe(1);
  });

  it("updates DOM properties from live values", () => {
    const store = createNexus({ state: { pending: false } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");

    renderer.mount(<button disabled={$.pending}>Save</button>, host);
    const button = host.querySelector("button")!;
    expect(button.disabled).toBe(false);

    store.set({ pending: true });
    renderer.flush();
    expect(button.disabled).toBe(true);
  });

  it("creates SVG descendants in the SVG namespace", () => {
    const host = document.createElement("div");
    const renderer = createDOMRenderer();

    renderer.mount(
      <svg viewBox="0 0 10 10">
        <circle cx="5" cy="5" r="4" style={{ fill: "red" }} />
        <foreignObject>
          <div>HTML</div>
        </foreignObject>
      </svg>,
      host
    );

    expect(host.querySelector("svg")?.namespaceURI).toBe(
      "http://www.w3.org/2000/svg"
    );
    expect(host.querySelector("circle")?.namespaceURI).toBe(
      "http://www.w3.org/2000/svg"
    );
    expect(host.querySelector("circle")?.getAttribute("style")).toContain(
      "fill: red"
    );
    expect(host.querySelector("foreignObject div")?.namespaceURI).toBe(
      "http://www.w3.org/1999/xhtml"
    );
  });

  it("tracks only keys read by a selector", () => {
    const store = createNexus({
      state: { first: "Ada", last: "Lovelace", unrelated: 0 },
    });
    const commits = vi.fn();
    const renderer = createDOMRenderer({
      schedule: "manual",
      onCommit: commits,
    });
    const host = document.createElement("div");
    const state = store.get();
    const fullName = createTrackedSelector(store, ({ first, last }: typeof state) => `${first} ${last}`);

    renderer.mount(<p>{fullName}</p>, host);
    store.set({ unrelated: 1 });
    renderer.flush();

    expect(commits).not.toHaveBeenCalled();
    expect(host.textContent).toBe("Ada Lovelace");

    store.set({ last: "Byron" });
    renderer.flush();
    expect(host.textContent).toBe("Ada Byron");
    expect(commits).toHaveBeenCalledOnce();
  });

  it("changes selector dependencies when a conditional branch changes", () => {
    const store = createNexus({
      state: { useA: true, a: "A", b: "B" },
    });
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const initial = store.get();
    const selected = createTrackedSelector(store, (state: typeof initial) => (
      state.useA ? state.a : state.b
    ));

    renderer.mount(<p>{selected}</p>, host);
    store.set({ useA: false });
    renderer.flush();
    expect(host.textContent).toBe("B");

    store.set({ a: "ignored" });
    renderer.flush();
    expect(host.textContent).toBe("B");

    store.set({ b: "next" });
    renderer.flush();
    expect(host.textContent).toBe("next");
  });

  it("deduplicates repeated changes before a microtask commit", async () => {
    const store = createNexus({ state: { count: 0 } });
    const $ = bind(store);
    const commits = vi.fn();
    const renderer = createDOMRenderer({ onCommit: commits });
    const host = document.createElement("div");

    renderer.mount(<p>{$.count}</p>, host);
    store.set({ count: 1 });
    store.set({ count: 2 });
    store.set({ count: 3 });

    expect(host.textContent).toBe("0");
    await Promise.resolve();

    expect(host.textContent).toBe("3");
    expect(commits).toHaveBeenCalledTimes(1);
    expect(commits.mock.calls[0]?.[0].updates).toBe(1);
  });

  it("can align a deduplicated commit to an animation frame", () => {
    const store = createNexus({ state: { value: 0 } });
    const $ = bind(store);
    const host = document.createElement("div");
    let frame: FrameRequestCallback | undefined;
    const requestFrame = vi
      .spyOn(globalThis, "requestAnimationFrame")
      .mockImplementation((callback) => {
        frame = callback;
        return 1;
      });
    const renderer = createDOMRenderer({ schedule: "animationFrame" });
    renderer.mount(<p>{$.value}</p>, host);

    store.set({ value: 1 });
    store.set({ value: 2 });
    expect(host.textContent).toBe("0");
    expect(requestFrame).toHaveBeenCalledOnce();

    frame?.(performance.now());
    expect(host.textContent).toBe("2");
    requestFrame.mockRestore();
  });

  it("preserves update provenance in commit events", () => {
    type Context = { source: string; meta?: Record<string, unknown> };
    const store = createNexus({ state: { value: 0 } });
    const $ = bind(store);
    const events: CommitEvent<Context>[] = [];
    const renderer = createDOMRenderer<Context>({
      schedule: "manual",
      onCommit: (event) => events.push(event),
    });
    const host = document.createElement("div");

    renderer.mount(<p>{$.value}</p>, host);
    store.set(
      { value: 1 },
      { source: "server", meta: { requestId: 7 } }
    );
    renderer.flush();

    expect(events).toEqual([
      {
        updates: 1,
        contexts: [{ source: "server", meta: { requestId: 7 } }],
      },
    ]);
  });

  it("removes subscriptions, events, DOM and component cleanup on dispose", () => {
    const store = createNexus({ state: { count: 0 } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const event = vi.fn();
    const cleanup = vi.fn();

    function View() {
      onCleanup(cleanup);
      return <button onClick={event}>{$.count}</button>;
    }

    const root = renderer.mount(<View />, host);
    const button = host.querySelector("button")!;
    root.dispose();

    button.click();
    store.set({ count: 1 });
    renderer.flush();

    expect(host.childNodes).toHaveLength(0);
    expect(event).not.toHaveBeenCalled();
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("cleans an owner when initial component mounting throws", () => {
    const cleanup = vi.fn();
    const renderer = createDOMRenderer();
    const host = document.createElement("div");

    function Broken(): never {
      onCleanup(cleanup);
      throw new Error("mount failed");
    }

    expect(() => renderer.mount(<Broken />, host)).toThrow("mount failed");
    expect(cleanup).toHaveBeenCalledOnce();
    expect(host.childNodes).toHaveLength(0);
  });

  it("cleans completed keyed rows when a later initial row throws", () => {
    const firstCleanup = vi.fn();
    const app = createApp();
    const nexus = createNexus({
      state: {
        items: [
          { id: 1, broken: false },
          { id: 2, broken: true },
        ],
      },
    });
    const $ = bind(nexus);
    const host = document.createElement("div");

    function Row({ id, broken }: { id: number; broken: boolean }) {
      if (id === 1) onCleanup(firstCleanup);
      if (broken) throw new Error("keyed mount failed");
      return <span>{id}</span>;
    }

    expect(() =>
      app.render(
        $.items.each(
          ($item) => (
            <Row id={$item.id.get()} broken={$item.broken.get()} />
          )
        ),
        host
      )
    ).toThrow("keyed mount failed");
    expect(firstCleanup).toHaveBeenCalledOnce();
    expect(host.childNodes).toHaveLength(0);
  });

  it("renders a local fallback and cleans a failed initial subtree", () => {
    const cleanup = vi.fn();
    const onError = vi.fn();
    const renderer = createDOMRenderer({ onError });
    const host = document.createElement("div");

    function Broken(): never {
      onCleanup(cleanup);
      throw new Error("initial boundary failure");
    }

    renderer.mount(
      <ErrorBoundary
        fallback={(error) => <p role="alert">{(error as Error).message}</p>}
      >
        <Broken />
      </ErrorBoundary>,
      host
    );

    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      "initial boundary failure"
    );
    expect(cleanup).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("recovers a failed reactive subtree through the boundary reset", () => {
    const store = createNexus({ state: { value: 1, sibling: "before" } });
    const $ = bind(store);
    const onError = vi.fn();
    const renderer = createDOMRenderer({ schedule: "manual", onError });
    const host = document.createElement("div");

    renderer.mount(
      [
        <ErrorBoundary
          fallback={(error, reset) => (
            <button onClick={reset}>{(error as Error).message}</button>
          )}
        >
          {$.value.branch((value) => {
            if (value < 0) throw new Error("reactive boundary failure");
            return <strong>{value}</strong>;
          })}
        </ErrorBoundary>,
        <span>{$.sibling}</span>,
      ],
      host
    );

    store.set({ value: -1, sibling: "after" });
    renderer.flush();

    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("button")?.textContent).toBe(
      "reactive boundary failure"
    );
    expect(host.querySelector("span")?.textContent).toBe("after");
    expect(onError).not.toHaveBeenCalled();

    store.set({ value: 2 });
    renderer.flush();
    host.querySelector("button")?.click();

    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("2");
  });

  it("propagates a failed fallback to the next boundary", () => {
    const renderer = createDOMRenderer();
    const host = document.createElement("div");

    function Broken(): never {
      throw new Error("child failed");
    }

    renderer.mount(
      <ErrorBoundary
        fallback={(error) => <p>Outer: {(error as Error).message}</p>}
      >
        <ErrorBoundary
          fallback={() => {
            throw new Error("fallback failed");
          }}
        >
          <Broken />
        </ErrorBoundary>
      </ErrorBoundary>,
      host
    );

    expect(host.textContent).toBe("Outer: fallback failed");
  });

  it("routes keyed row update errors through the surrounding boundary", () => {
    const app = createApp();
    const nexus = createNexus({
      state: { items: [{ id: 1, value: 1 }] },
    });
    const $ = bind(nexus);
    const { list } = createListHelpers(nexus.get, nexus.set);
    const host = document.createElement("div");
    const root = app.render(
      <ErrorBoundary fallback={<p>List failed</p>}>
        {$.items.each(
          (item) =>
            item.branch((value) => {
              if (value.value < 0) throw new Error("row failed");
              return <strong>{value.value}</strong>;
            })
        )}
      </ErrorBoundary>,
      host,
      { schedule: "manual" }
    );

    list("items").replace(0, { id: 1, value: -1 });
    root.flush();

    expect(host.textContent).toBe("List failed");
  });

  it("keeps the previous branch and continues a commit after an update error", () => {
    const store = createNexus({ state: { branch: 1, sibling: "before" } });
    const $ = bind(store);
    const onError = vi.fn();
    const renderer = createDOMRenderer({ schedule: "manual", onError });
    const host = document.createElement("div");

    renderer.mount(
      [
        $.branch.branch((value) => {
          if (value < 0) throw new Error("branch failed");
          return <strong>{value}</strong>;
        }),
        <span>{$.sibling}</span>,
      ],
      host
    );
    const previousBranch = host.querySelector("strong");

    store.set({ branch: -1, sibling: "after" });
    renderer.flush();

    expect(onError).toHaveBeenCalledOnce();
    expect(host.querySelector("strong")).toBe(previousBranch);
    expect(previousBranch?.textContent).toBe("1");
    expect(host.querySelector("span")?.textContent).toBe("after");
  });

  it("replaces an owned if branch and cleans up the removed component", () => {
    const store = createNexus({ state: { visible: true } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const cleanup = vi.fn();
    let visibleRuns = 0;

    function Visible() {
      visibleRuns++;
      onCleanup(cleanup);
      return <strong>Visible branch</strong>;
    }

    renderer.mount($.visible.if(<Visible />, <em>Hidden branch</em>), host);

    const visibleNode = host.querySelector("strong");
    expect(visibleNode?.textContent).toBe("Visible branch");

    store.set({ visible: false }, "hide");
    renderer.flush();

    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("Hidden branch");
    expect(cleanup).toHaveBeenCalledOnce();

    store.set({ visible: true }, "show");
    renderer.flush();

    expect(host.querySelector("strong")?.textContent).toBe("Visible branch");
    expect(host.querySelector("strong")).not.toBe(visibleNode);
    expect(visibleRuns).toBe(2);
  });

  it("renders an ordinary ternary inside a live structural region", () => {
    const store = createNexus({ state: { authorized: false } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const loginCleanup = vi.fn();

    function Login() {
      onCleanup(loginCleanup);
      return <button>Log in</button>;
    }

    function Profile() {
      return <h2>Profile</h2>;
    }

    renderer.mount(
      $.authorized.branch((authorized) =>
        authorized ? <Profile /> : <Login />
      ),
      host
    );

    expect(host.querySelector("button")?.textContent).toBe("Log in");
    const comments = document.createTreeWalker(host, NodeFilter.SHOW_COMMENT);
    expect(comments.nextNode()).toBeNull();

    store.set({ authorized: true }, "login");
    renderer.flush();

    expect(host.querySelector("button")).toBeNull();
    expect(host.querySelector("h2")?.textContent).toBe("Profile");
    expect(loginCleanup).toHaveBeenCalledOnce();
    const updatedComments = document.createTreeWalker(
      host,
      NodeFilter.SHOW_COMMENT
    );
    expect(updatedComments.nextNode()).toBeNull();
  });

  it("does not replace a rendered branch while a mapped condition is equal", () => {
    const store = createNexus({ state: { count: 1 } });
    const $ = bind(store);
    const positive = $.count.map((count) => count >= 0);
    const commits = vi.fn();
    const renderer = createDOMRenderer({
      schedule: "manual",
      onCommit: commits,
    });
    const host = document.createElement("div");

    renderer.mount(
      positive.branch((isPositive) =>
        isPositive ? <strong>Positive</strong> : <em>Negative</em>
      ),
      host
    );

    const positiveNode = host.querySelector("strong");
    store.set({ count: 2 });
    renderer.flush();

    expect(host.querySelector("strong")).toBe(positiveNode);
    expect(commits).not.toHaveBeenCalled();

    store.set({ count: -1 });
    renderer.flush();

    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("Negative");
    expect(commits).toHaveBeenCalledOnce();
  });

  it("keeps a dynamic branch while its structural key is equal", () => {
    const store = createNexus({ state: { count: 1 } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const cleanup = vi.fn();

    function Positive() {
      onCleanup(cleanup);
      return <strong>Positive</strong>;
    }

    renderer.mount(
      $.count.branch(
        (count) => (count >= 0 ? <Positive /> : <em>Negative</em>),
        { key: (count) => count >= 0 }
      ),
      host
    );
    const branch = host.querySelector("strong");

    store.set({ count: 2 });
    renderer.flush();
    expect(host.querySelector("strong")).toBe(branch);
    expect(cleanup).not.toHaveBeenCalled();

    store.set({ count: -1 });
    renderer.flush();
    expect(host.querySelector("strong")).toBeNull();
    expect(host.querySelector("em")?.textContent).toBe("Negative");
    expect(cleanup).toHaveBeenCalledOnce();
  });

  it("switches an if branch only when source truthiness changes", () => {
    const app = createApp();
    const nexus = createNexus({ state: { count: 1 } });
    const $ = bind(nexus);
    const host = document.createElement("div");
    const positiveCleanup = vi.fn();

    function Positive() {
      onCleanup(positiveCleanup);
      return <strong>Positive</strong>;
    }

    const root = app.render(
      $.count.if(<Positive />, <em>Not positive</em>),
      host,
      { schedule: "manual" }
    );
    const positive = host.querySelector("strong");

    nexus.set({ count: 2 });
    root.flush();
    expect(host.querySelector("strong")).toBe(positive);
    expect(positiveCleanup).not.toHaveBeenCalled();

    nexus.set({ count: 0 });
    root.flush();
    expect(host.textContent).toBe("Not positive");
    expect(positiveCleanup).toHaveBeenCalledOnce();
  });

  it("binds if to a live row field even when its name overlaps the method", () => {
    const data = createNexus({ state: { rows: [{ id: 1, if: false }] } });
    const $ = bind(data);
    const host = document.createElement("div");
    const root = render($.rows.each(($row) => (
      <p>{$row.$field("if").if("Ready", "Waiting")}</p>
    )), host, { schedule: "manual" });
    const row = host.querySelector("p");
    expect(row?.textContent).toBe("Waiting");

    data.set({ rows: [{ id: 1, if: true }] });
    root.flush();
    expect(host.querySelector("p")).toBe(row);
    expect(row?.textContent).toBe("Ready");
    root.dispose();
  });

  it("generates a row context ID on first read", () => {
    const generateId = vi.spyOn(Owner.prototype, "id");
    const $ = bind(createNexus({ state: { tags: ["review"] } }));
    const report = vi.fn();
    const host = document.createElement("div");
    const root = render($.tags.each((tag, row) => (
      <button onClick={() => report(row.id)}>{tag}</button>
    )), host);
    try {
      expect(generateId).not.toHaveBeenCalled();
      const button = host.querySelector("button")!;
      button.click();
      button.click();
      expect(generateId).toHaveBeenCalledOnce();
      const id = report.mock.calls[0]![0];
      expect(id).toMatch(/^nxs-[A-Za-z0-9]{7}$/);
      expect(report.mock.calls).toEqual([[id], [id]]);
    } finally {
      root.dispose();
      generateId.mockRestore();
    }
  });

  it("keeps generated row IDs through known moves of equal values", () => {
    const data = createNexus({ state: { items: ["same", "same", "other"] } });
    const $ = bind(data);
    const items = createListHelpers(data.get, data.set).list("items");
    const host = document.createElement("div");
    const root = render($.items.each((item, { id }) => <p id={id}>{item}</p>),
      host, { schedule: "manual" });
    const before = [...host.children];
    expect(new Set(before.map((row) => row.id)).size).toBe(3);

    items.move(0, 2);
    items.reverse();
    root.flush();
    expect([...host.children]).toEqual([before[0], before[2], before[1]]);

    data.set({ items: ["different", "same", "other"] });
    root.flush();
    expect([...host.children].map((row) => row.textContent)).toEqual(["different", "same", "other"]);
    expect(host.children[2]).toBe(before[2]);
    expect(before).not.toContain(host.children[1]);
    root.dispose();
  });

  it("preserves keyed rows while reordering and removes owned rows", () => {
    const first = { id: 1, label: "First" };
    const second = { id: 2, label: "Second" };
    const store = createNexus({ state: { items: [first, second] } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    const cleanups = new Map<number, ReturnType<typeof vi.fn>>();

    function Row({ item }: { item: LiveItem<{ id: number; label: string }> }) {
      const cleanup = vi.fn();
      cleanups.set(item.id.get(), cleanup);
      onCleanup(cleanup);
      return <li data-id={item.id}>{item.label}</li>;
    }

    renderer.mount(
      <ul>
        {$.items.each(
          (item) => <Row item={item} />
        )}
      </ul>,
      host
    );

    const firstNode = host.querySelector('[data-id="1"]');
    const secondNode = host.querySelector('[data-id="2"]');
    const comments = document.createTreeWalker(host, NodeFilter.SHOW_COMMENT);
    expect(comments.nextNode()).toBeNull();
    const [storedFirst, storedSecond] = store.get("items");

    store.set({ items: [storedSecond!, storedFirst!] });
    renderer.flush();

    expect(Array.from(host.querySelectorAll("li"))).toEqual([
      secondNode,
      firstNode,
    ]);
    expect(cleanups.get(1)).not.toHaveBeenCalled();
    expect(cleanups.get(2)).not.toHaveBeenCalled();

    store.set({ items: [storedSecond!] });
    renderer.flush();

    expect(host.querySelector('[data-id="1"]')).toBeNull();
    expect(cleanups.get(1)).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-id="2"]')).toBe(secondNode);
  });

  it("updates a keyed row without replacing its DOM or focus", () => {
    const first = { id: 1, label: "First" };
    const second = { id: 2, label: "Second" };
    const store = createNexus({ state: { items: [first, second] } });
    const $ = bind(store);
    const renderer = createDOMRenderer({ schedule: "manual" });
    const host = document.createElement("div");
    document.body.appendChild(host);

    renderer.mount(
      $.items.each(
        (item) => (
          <label data-id={item.id}>
            <input value={item.label} />
            <span>{item.label}</span>
          </label>
        )
      ),
      host
    );

    const firstNode = host.querySelector('[data-id="1"]');
    const secondNode = host.querySelector('[data-id="2"]');
    const secondInput = secondNode?.querySelector("input");
    secondInput?.focus();
    const [storedFirst, storedSecond] = store.get("items");
    store.set({
      items: [storedFirst!, { ...storedSecond!, label: "Updated" }],
    });
    renderer.flush();

    expect(host.querySelector('[data-id="1"]')).toBe(firstNode);
    expect(host.querySelector('[data-id="2"]')).toBe(secondNode);
    expect(host.querySelector('[data-id="2"]')?.textContent).toBe("Updated");
    expect(secondInput?.value).toBe("Updated");
    expect(document.activeElement).toBe(secondInput);
    host.remove();
  });

  it("moves and removes keyed rows with multiple root nodes", () => {
    const app = createApp();
    const nexus = createNexus({
      state: {
        items: [
          { id: 1, label: "First" },
          { id: 2, label: "Second" },
        ],
      },
    });
    const $ = bind(nexus);
    const { list } = createListHelpers(nexus.get, nexus.set);
    const host = document.createElement("div");
    const root = app.render(
      $.items.each(
        ($item) => (
          <>
            <span data-id={$item.id}>{$item.label}</span>
            <i data-tail={$item.id}>tail</i>
          </>
        )
      ),
      host,
      { schedule: "manual" }
    );
    const secondHead = host.querySelector('[data-id="2"]');
    const secondTail = host.querySelector('[data-tail="2"]');

    list("items").move(1, 0);
    root.flush();

    expect(Array.from(host.children)).toEqual([
      secondHead,
      secondTail,
      host.querySelector('[data-id="1"]'),
      host.querySelector('[data-tail="1"]'),
    ]);

    list("items").remove(0);
    root.flush();

    expect(secondHead?.isConnected).toBe(false);
    expect(secondTail?.isConnected).toBe(false);
    expect(host.children).toHaveLength(2);
  });

  it("reads item fields that collide with LiveValue methods", () => {
    const app = createApp();
    const nexus = createNexus({
      state: { items: [{ id: 1, get: "Initial" }] },
    });
    const $ = bind(nexus);
    const { list } = createListHelpers(nexus.get, nexus.set);
    const host = document.createElement("div");
    const root = app.render(
      $.items.each(
        ($item) => <span>{$item.$field("get")}</span>
      ),
      host,
      { schedule: "manual" }
    );
    const span = host.querySelector("span");

    list("items").replace(0, { id: 1, get: "Updated" });
    root.flush();

    expect(host.querySelector("span")).toBe(span);
    expect(span?.textContent).toBe("Updated");
  });
});

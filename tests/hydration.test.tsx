/** @jsxImportSource nexus-dom */
import { bind } from "../src/live.js";
import { hydrate } from "../src/render.js";
import { createNexus } from "nexus-state";
import { describe, expect, it, vi } from "vitest";
import {
  createApp,
  ErrorBoundary,
  NexusDOMError,
  persist,
  store,
  component,
} from "nexus-dom";
import { renderToString } from "nexus-dom/server";

describe("nexus-dom hydration", () => {
  it.each([undefined, "form-->root"])(
    "uses the server idPrefix %s without client options or store snapshots",
    (idPrefix) => {
      const click = vi.fn();
      const Field = component(({ id }) => <button id={id} onClick={() => click(id)}>Email</button>);
      const host = document.createElement("div");
      host.innerHTML = renderToString(<Field />, {
        hydration: true,
        ...(idPrefix === undefined ? {} : { idPrefix }),
      });
      const button = host.querySelector("button")!;
      const serverId = button.id;
      const app = createApp();

      if (idPrefix !== undefined) {
        expect(() => app.hydrate(<Field />, host, { idPrefix: "wrong" })).toThrowError(
          expect.objectContaining({ code: "HYDRATION_STATE_INVALID" })
        );
      }
      const root = app.hydrate(<Field />, host);
      expect(host.querySelector("button")).toBe(button);
      button.click();
      expect(click).toHaveBeenCalledWith(serverId);
      root.dispose();
      expect(host.childNodes).toHaveLength(0);
    }
  );

  it("reuses elements and attaches live text, properties, events and refs", () => {
    const store = createNexus({ state: { count: 0 } });
    const $ = bind(store);
    const ref: { current: HTMLButtonElement | null } = { current: null };
    const click = vi.fn();
    const App = () => (
      <button ref={ref} data-count={$.count} onClick={click}>
        {$.count}
      </button>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />, {
      hydration: true,
      idPrefix: "counter",
    });
    const button = host.querySelector("button")!;

    const root = hydrate(<App />, host, {
      schedule: "manual",
      idPrefix: "counter",
    });

    expect(host.querySelector("button")).toBe(button);
    expect(ref.current).toBe(button);
    expect(host.innerHTML).toBe('<button data-count="0">0</button>');

    store.set({ count: 1 });
    root.flush();
    button.click();

    expect(button.dataset.count).toBe("1");
    expect(button.textContent).toBe("1");
    expect(click).toHaveBeenCalledOnce();

    root.dispose();
    expect(ref.current).toBe(null);
    expect(host.childNodes).toHaveLength(0);
  });

  it("hydrates an initially empty live text node", () => {
    const store = createNexus({ state: { value: "" } });
    const $ = bind(store);
    const host = document.createElement("div");
    host.innerHTML = renderToString(<p>{$.value}</p>, { hydration: true });

    const root = hydrate(<p>{$.value}</p>, host, { schedule: "manual" });
    const paragraph = host.querySelector("p")!;

    expect(paragraph.childNodes).toHaveLength(1);
    expect(paragraph.firstChild?.nodeType).toBe(Node.TEXT_NODE);

    store.set({ value: "ready" });
    root.flush();

    expect(paragraph.textContent).toBe("ready");
  });

  it("hydrates standalone store views and keeps tracked reconciliation", () => {
    let setups = 0;
    const counter = store({
      state: { count: 0 },
      acts: ({ get, set }) => ({
        increment() {
          set({ count: get("count") + 1 });
        },
      }),
      setup() {
        setups++;
      },
    });
    const Counter = component(
      ({ id, state, acts }) => (
        <>
          <button id={id} aria-describedby={`${id}-hint`} onClick={acts.increment}>{state.count}</button>
          <p id={`${id}-hint`}>Increment the counter</p>
        </>
      ),
      [counter]
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<Counter />, {
      hydration: true,
      idPrefix: "app",
    });
    const button = host.querySelector("button")!;
    const hint = host.querySelector("p")!;
    const serverId = button.id;
    const app = createApp();

    const root = app.hydrate(<Counter />, host, {
      schedule: "manual",
      idPrefix: "app",
    });

    expect(setups).toBe(1);
    expect(host.querySelector("button")).toBe(button);
    button.click();
    root.flush();

    expect(host.querySelector("button")).toBe(button);
    expect(button.textContent).toBe("1");
    expect(button.id).toBe(serverId);
    expect(button.getAttribute("aria-describedby")).toBe(hint.id);
    expect(hint.id).toBe(`${serverId}-hint`);

    app.dispose();
    expect(host.childNodes).toHaveLength(0);
  });

  it("restores lazy store state before hydration and client setup", () => {
    const initial = {
      count: 41,
      label: "</script><script>unsafe</script>",
    };
    let setupCount = -1;
    const counter = store({
      state: initial,
      acts: ({ get, set }) => ({
        increment() {
          set({ count: get("count") + 1 });
        },
      }),
      setup({ nexus }) {
        setupCount = nexus.get("count");
      },
    });
    const Counter = component(
      ({ state, acts }) => (
        <button onClick={acts.increment}>{state.label}: {state.count}</button>
      ),
      [counter]
    );
    const html = renderToString(<Counter />, {
      hydration: true,
      idPrefix: "state",
    });
    expect(html).toContain("\\u003c/script\\u003e");
    const host = document.createElement("div");
    host.innerHTML = html;
    const button = host.querySelector("button")!;
    initial.count = 0;
    initial.label = "client default";
    const app = createApp();

    const root = app.hydrate(<Counter />, host, {
      schedule: "manual",
      idPrefix: "state",
    });

    expect(setupCount).toBe(41);
    expect(host.querySelector("button")).toBe(button);
    expect(
      Array.from(host.childNodes).some((node) => node.nodeType === 8)
    ).toBe(false);
    expect(button.textContent).toBe("</script><script>unsafe</script>: 41");

    button.click();
    root.flush();
    expect(button.textContent).toBe("</script><script>unsafe</script>: 42");
  });

  it("restores dependency stores before dependent setup", () => {
    const baseState = { count: 9 };
    const detailState = { label: "server" };
    const base = store({ state: baseState });
    let setupValues: unknown[] = [];
    const detail = store(
      {
        state: detailState,
        setup({ nexus, dependencies }) {
          setupValues = [dependencies.get("count"), nexus.get("label")];
        },
      },
      [base]
    );
    const Summary = component(
      ({ state }) => <p>{state.count}: {state.label}</p>,
      [base, detail]
    );
    const html = renderToString(<Summary />, { hydration: true });
    baseState.count = 0;
    detailState.label = "client";
    const host = document.createElement("div");
    host.innerHTML = html;

    createApp().hydrate(<Summary />, host);

    expect(setupValues).toEqual([9, "server"]);
    expect(host.textContent).toBe("9: server");
  });

  it("loads persisted preferences after hydration and disconnects on app disposal", () => {
    const storage = {
      getItem: vi.fn(() => '{"version":0,"state":{"label":"Saved"}}'),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    const commits = vi.fn();
    const onError = vi.fn();
    let change = () => {};
    const preferences = store({
      state: { label: "Server" },
      mount({ nexus }) {
        change = () => nexus.set({ label: "Changed" }, "test");
        return persist(nexus, { key: "preferences", storage });
      },
    });
    const mountModel = vi.fn();
    const model = store({
      state: {},
      mount({ dependencies }) {
        mountModel(dependencies.get("label"));
      },
    }, [preferences]);
    const Panel = component(
      ({ state }) => <p>{state.label}</p>,
      [model, preferences]
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<Panel />, { hydration: true });
    const paragraph = host.firstChild;
    expect(storage.getItem).not.toHaveBeenCalled();

    const app = createApp();
    const root = app.hydrate(<Panel />, host, {
      schedule: "manual",
      onCommit: commits,
      onError,
    });
    expect(host.firstChild).toBe(paragraph);
    expect(host.textContent).toBe("Server");
    expect(mountModel).toHaveBeenCalledExactlyOnceWith("Saved");
    root.flush();
    expect(host.textContent).toBe("Saved");
    expect(host.firstChild).toBe(paragraph);
    expect(onError).not.toHaveBeenCalled();
    expect(commits).toHaveBeenCalledWith(
      expect.objectContaining({
        contexts: [expect.objectContaining({ source: "storage" })],
      })
    );

    root.dispose();
    const secondRoot = app.render(<Panel />, host);
    expect(storage.getItem).toHaveBeenCalledOnce();
    secondRoot.dispose();
    change();
    expect(storage.setItem).toHaveBeenCalledOnce();
    app.dispose();
    change();
    expect(storage.setItem).toHaveBeenCalledOnce();
  });

  it("skips store mount when hydration rejects an unused snapshot", () => {
    const mount = vi.fn();
    const model = store({ state: { count: 1 }, mount });
    const Counter = component(({ state }) => <p>{state.count}</p>, [model]);
    const host = document.createElement("div");
    host.innerHTML = renderToString(<Counter />, { hydration: true });
    const marker = host.lastChild!;
    const payload = JSON.parse(marker.nodeValue!.slice("nxs:s".length));
    payload.stores.push(payload.stores[0]);
    marker.nodeValue = "nxs:s" + JSON.stringify(payload);
    const app = createApp();

    expect(() => app.hydrate(<Counter />, host)).toThrowError(
      expect.objectContaining({ code: "HYDRATION_STATE_INVALID" })
    );
    expect(mount).not.toHaveBeenCalled();
    expect(host.childNodes).toHaveLength(0);
    app.dispose();
  });

  it("keeps hydration state isolated between roots", () => {
    const initial = { count: 1 };
    const model = store({ state: initial });
    const Counter = component(({ state, id }) => <p id={id}>{state.count}</p>, [model]);
    const firstHTML = renderToString(<Counter />, {
      hydration: true,
      idPrefix: "first",
    });
    initial.count = 2;
    const secondHTML = renderToString(<Counter />, {
      hydration: true,
      idPrefix: "second",
    });
    initial.count = 0;
    const firstHost = document.createElement("div");
    const secondHost = document.createElement("div");
    firstHost.innerHTML = firstHTML;
    secondHost.innerHTML = secondHTML;

    createApp().hydrate(<Counter />, firstHost);
    createApp().hydrate(<Counter />, secondHost);

    expect(firstHost.textContent).toBe("1");
    expect(secondHost.textContent).toBe("2");
    expect(firstHost.firstElementChild!.id).not.toBe(secondHost.firstElementChild!.id);
  });

  it("keeps restored state when a mismatch remounts the root", () => {
    const initial = { count: 7 };
    const model = store({ state: initial });
    const Counter = component(({ state }) => <p>{state.count}</p>, [model]);
    const host = document.createElement("div");
    host.innerHTML = renderToString(<Counter />, { hydration: true });
    host.querySelector("p")!.outerHTML = "<section>Mismatch</section>";
    initial.count = 0;
    const onError = vi.fn();

    createApp().hydrate(<Counter />, host, { onError });

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "HYDRATION_MISMATCH" })
    );
    expect(host.innerHTML).toBe("<p>7</p>");
  });

  it("rejects a hydration snapshot for a different store shape", () => {
    const model = store({ state: { count: 1 } });
    const Counter = component(({ state }) => <p>{state.count}</p>, [model]);
    const host = document.createElement("div");
    host.innerHTML = renderToString(<Counter />, { hydration: true });
    const marker = Array.from(host.childNodes).find(
      (node): node is Comment =>
        node.nodeType === 8 && node.nodeValue!.startsWith("nxs:s")
    )!;
    marker.nodeValue = "nxs:s" + JSON.stringify({
      v: 1,
      stores: [{ keys: ["other"], state: { other: 1 } }],
    });

    expect(() => createApp().hydrate(<Counter />, host)).toThrowError(
      expect.objectContaining({ code: "HYDRATION_STATE_INVALID" })
    );
  });

  it("rejects state that cannot be represented by the JSON contract", () => {
    const model = store({ state: { value: 1n } });
    const Value = component(({ state }) => <p>{state.value}</p>, [model]);

    expect(() =>
      renderToString(<Value />, { hydration: true })
    ).toThrowError(expect.objectContaining({ code: "HYDRATION_STATE_INVALID" }));
  });

  it.each([
    { value: new Date("2026-01-01T00:00:00Z") },
    { value: Number.NaN },
  ])("rejects lossy hydration state %#", (state) => {
    const model = store({ state });
    const Value = component(({ state }) => <p>{String(state.value)}</p>, [model]);

    expect(() =>
      renderToString(<Value />, { hydration: true })
    ).toThrowError(expect.objectContaining({ code: "HYDRATION_STATE_INVALID" }));
  });

  it("can retry a restored store after setup throws", () => {
    let attempts = 0;
    const model = store({
      state: { count: 7 },
      setup() {
        attempts++;
        if (attempts === 1) throw new Error("setup failed");
      },
    });
    const Counter = component(({ state }) => <p>{state.count}</p>, [model]);
    const html = renderToString(<Counter />, { hydration: true });
    const host = document.createElement("div");
    host.innerHTML = html;
    const app = createApp();

    expect(() => app.hydrate(<Counter />, host)).toThrow("setup failed");

    host.innerHTML = html;
    expect(() => app.hydrate(<Counter />, host)).not.toThrow();
    expect(attempts).toBe(2);
  });

  it("hydrates populated and empty dynamic regions", () => {
    const state = createNexus({
      state: { visible: true, deferred: false },
    });
    const $ = bind(state);
    const App = () => (
      <main>
        {$.visible.branch((visible) => visible ? <input value="kept" /> : null)}
        {$.deferred.branch((visible) => visible ? <strong>Ready</strong> : null)}
        {$.visible.if(<em>Shown</em>, <b>Hidden</b>)}
        {$.deferred.map(Boolean).if(<i>Deferred</i>)}
        <span>After</span>
      </main>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />, { hydration: true });
    const input = host.querySelector("input")!;
    const after = host.querySelector("span")!;

    const root = hydrate(<App />, host, { schedule: "manual" });

    expect(host.querySelector("input")).toBe(input);
    expect(host.querySelector("em")?.textContent).toBe("Shown");
    expect(host.querySelector("span")).toBe(after);

    state.set({ visible: false, deferred: true });
    root.flush();

    expect(host.querySelector("input")).toBe(null);
    expect(host.querySelector("strong")?.textContent).toBe("Ready");
    expect(host.querySelector("em")).toBe(null);
    expect(host.querySelector("b")?.textContent).toBe("Hidden");
    expect(host.querySelector("i")?.textContent).toBe("Deferred");
    expect(host.querySelector("span")).toBe(after);
  });

  it("hydrates rows with generated IDs without requiring keys in the data", () => {
    const $ = bind(createNexus({ state: { items: ["same", "same"] } }));
    const App = () => <ol>{$.items.each((item, { id }) => <li id={id}>{item}</li>)}</ol>;
    const host = document.createElement("div");
    const idPrefix = "anonymous-rows";
    host.innerHTML = renderToString(<App />, { hydration: true, idPrefix });
    const rows = [...host.querySelectorAll("li")];
    const serverIds = rows.map((row) => row.id);
    const onError = vi.fn();
    const root = hydrate(<App />, host, { idPrefix, onError });

    expect(onError).not.toHaveBeenCalled();
    expect(new Set(serverIds).size).toBe(2);
    expect([...host.querySelectorAll("li")]).toEqual(rows);
    expect(rows.map((row) => row.id)).toEqual(serverIds);
    root.dispose();
  });

  it("hydrates keyed multi-node rows and preserves them through reconciliation", () => {
    const state = createNexus({
      state: {
        items: [
          { id: 1, label: "One" },
          { id: 2, label: "Two" },
          { id: 3, label: "Three" },
        ],
      },
    });
    const $ = bind(state);
    const App = () => (
      <ul>
        {$.items.each(
          ($item) => (
            <>
              <li data-item={$item.id.get()}>
                <input value={$item.label} />
                <span>{$item.label}</span>
              </li>
              <small data-tail={$item.id.get()}>tail</small>
            </>
          )
        )}
      </ul>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />, { hydration: true });
    const rows = new Map(
      Array.from(host.querySelectorAll("li"), (row) => [row.dataset.item, row])
    );
    const input = rows.get("2")!.querySelector("input")!;

    const root = hydrate(<App />, host, { schedule: "manual" });

    expect(host.querySelector('[data-item="2"]')).toBe(rows.get("2"));

    state.set({
      items: [
        { id: 3, label: "Third" },
        { id: 2, label: "Second" },
        { id: 1, label: "First" },
      ],
    });
    root.flush();

    expect(Array.from(host.querySelectorAll("li"), (row) => row.dataset.item)).toEqual([
      "3",
      "2",
      "1",
    ]);
    expect(host.querySelector('[data-item="2"]')).toBe(rows.get("2"));
    expect(rows.get("2")!.querySelector("input")).toBe(input);
    expect(rows.get("2")!.textContent).toBe("Second");
    expect(input.value).toBe("Second");
    expect(Array.from(host.querySelectorAll("small"), (tail) => tail.dataset.tail)).toEqual([
      "3",
      "2",
      "1",
    ]);
  });

  it("creates a client anchor for an empty keyed row", () => {
    const state = createNexus({
      state: { items: [{ id: 1, visible: false }, { id: 2, visible: true }] },
    });
    const $ = bind(state);
    const App = () => (
      <ul>
        {$.items.each(
          ($item) => $item.visible.get() ? <li>{$item.id}</li> : null
        )}
      </ul>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />, { hydration: true });

    const root = hydrate(<App />, host, { schedule: "manual" });
    const list = host.querySelector("ul")!;

    expect(list.childNodes).toHaveLength(3);
    expect(list.firstChild?.nodeType).toBe(Node.TEXT_NODE);

    state.set({ items: [{ id: 2, visible: true }] });
    root.flush();

    expect(list.childNodes).toHaveLength(2);
    expect(list.textContent).toBe("2");
  });

  it("hydrates an error fallback and supports client reset", () => {
    const state = createNexus({ state: { broken: true } });
    const $ = bind(state);
    const Broken = () => {
      if ($.broken.get()) throw new Error("broken");
      return <p>Recovered</p>;
    };
    const App = () => (
      <ErrorBoundary
        fallback={(_error, reset) => (
          <button onClick={() => {
            state.set({ broken: false });
            reset();
          }}>
            Retry
          </button>
        )}
      >
        <Broken />
      </ErrorBoundary>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />, { hydration: true });
    const fallback = host.querySelector("button")!;

    const root = hydrate(<App />, host, { schedule: "manual" });

    expect(host.querySelector("button")).toBe(fallback);
    fallback.click();

    expect(host.querySelector("button")).toBe(null);
    expect(host.querySelector("p")?.textContent).toBe("Recovered");
    root.dispose();
  });

  it("does not turn a boundary hydration mismatch into a render fallback", () => {
    const Broken = () => {
      throw new Error("broken");
    };
    const App = () => (
      <ErrorBoundary fallback={<button>Fallback</button>}>
        <Broken />
      </ErrorBoundary>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />);
    host.querySelector("button")!.outerHTML = "<section>Mismatch</section>";
    const mismatch = host.querySelector("section")!;
    const errors = vi.fn();

    hydrate(<App />, host, { onError: errors });

    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({ code: "HYDRATION_MISMATCH" })
    );
    expect(host.querySelector("section")).toBe(null);
    expect(mismatch.isConnected).toBe(false);
    expect(host.querySelector("button")?.textContent).toBe("Fallback");
  });

  it("disposes partial behavior and replaces the root after a mismatch", () => {
    const click = vi.fn();
    const App = () => (
      <>
        <button onClick={click}>Action</button>
        <p>Expected</p>
      </>
    );
    const host = document.createElement("div");
    host.innerHTML = renderToString(<App />);
    host.querySelector("p")!.outerHTML = "<section>Unexpected</section>";
    const button = host.querySelector("button")!;
    const errors = vi.fn();

    hydrate(<App />, host, { onError: errors });

    expect(errors).toHaveBeenCalledWith(expect.any(NexusDOMError));
    expect((errors.mock.calls[0]![0] as NexusDOMError).code).toBe(
      "HYDRATION_MISMATCH"
    );
    button.click();
    expect(click).not.toHaveBeenCalled();
    expect(host.querySelector("section")).toBe(null);
    expect(host.querySelector("p")?.textContent).toBe("Expected");
    host.querySelector("button")!.click();
    expect(click).toHaveBeenCalledOnce();
  });
});

/** @jsxImportSource nexus-dom */
import { bind } from "../src/live.js";
import { hydrate, render } from "../src/render.js";
import { createNexus } from "nexus-state";
import { expect, it, vi } from "vitest";
import type { LiveValue } from "nexus-dom";
import { jsx } from "nexus-dom/jsx-runtime";
import { renderToString } from "nexus-dom/server";

it("preserves explicit ARIA boolean values during rendering and hydration", () => {
  const state = createNexus({ state: { pressed: false as boolean | null } });
  const $ = bind(state);
  const view = <button aria-pressed={$.pressed} aria-expanded={true}>Toggle</button>;
  const client = document.createElement("main");
  const clientRoot = render(view, client);
  const clientButton = client.querySelector("button")!;
  expect(clientButton.getAttribute("aria-pressed")).toBe("false");
  expect(clientButton.getAttribute("aria-expanded")).toBe("true");
  clientRoot.dispose();

  const host = document.createElement("main");
  host.innerHTML = renderToString(view, { hydration: true });
  const button = host.querySelector("button")!;
  expect(button.getAttribute("aria-pressed")).toBe("false");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  const root = hydrate(view, host, { schedule: "manual" });
  expect(host.querySelector("button")).toBe(button);
  state.set({ pressed: true });
  root.flush();
  expect(button.getAttribute("aria-pressed")).toBe("true");
  state.set({ pressed: null });
  root.flush();
  expect(button.hasAttribute("aria-pressed")).toBe(false);
  root.dispose();
});

it("hydrates keyed attributes and cancels a pending write on disposal", () => {
  const state = createNexus({
    state: { items: [{ id: 1, status: "open" as string | null, pressed: false }] },
  });
  const $ = bind(state);
  let status!: LiveValue<string | null, unknown>;
  const view = $.items.each((item) => {
    status = item.status;
    return <button data-status={status} aria-pressed={item.pressed}>Select</button>;
  });
  const host = document.createElement("main");
  host.innerHTML = renderToString(view, { hydration: true });
  const button = host.querySelector("button")!;
  const root = hydrate(view, host, { schedule: "manual" });
  try {
    expect(host.querySelector("button")).toBe(button);
    expect(button.getAttribute("data-status")).toBe("open");
    expect(button.getAttribute("aria-pressed")).toBe("false");

    state.set({ items: [{ id: 1, status: null, pressed: true }] });
    root.flush();
    expect(button.hasAttribute("data-status")).toBe(false);
    expect(button.getAttribute("aria-pressed")).toBe("true");

    const stop = status.subscribe(() => root.dispose());
    try {
      state.set({ items: [{ id: 1, status: "queued", pressed: false }] });
      root.flush();
      expect(host.childNodes).toHaveLength(0);
      expect(button.hasAttribute("data-status")).toBe(false);
      expect(button.getAttribute("aria-pressed")).toBe("true");
    } finally {
      stop();
    }
  } finally {
    root.dispose();
  }
});

it("updates keyed custom attributes, styles and form properties after hydration", () => {
  const initial = {
    id: 1, status: "open" as string | null, value: "saved", checked: true, choice: "b", cx: 4,
    style: { color: "red", marginLeft: "4px", "--tone": "red" } as Record<string, string> | null,
  };
  const state = createNexus({ state: { items: [initial] } });
  const $ = bind(state);
  const view = $.items.each((item) => (
    <section status={item.status} style={item.style}>
      <input value={item.value} />
      <input type="checkbox" checked={item.checked} />
      <select value={item.choice}>
        <option value="a">A</option><option value="b">B</option><option value="c">C</option>
      </select>
      <svg><circle cx={item.cx} /></svg>
    </section>
  ));
  const host = document.createElement("main");
  host.innerHTML = renderToString(view, { hydration: true });
  const row = host.querySelector("section")!;
  const input = host.querySelector("input")!;
  const checkbox = host.querySelector<HTMLInputElement>('[type="checkbox"]')!;
  const select = host.querySelector("select")!;
  input.value = "draft";
  checkbox.checked = false;
  select.value = "a";
  const root = hydrate(view, host, { schedule: "manual" });
  try {
    expect(host.querySelector("section")).toBe(row);
    expect(input.value).toBe("draft");
    expect(checkbox.checked).toBe(false);
    expect(select.value).toBe("a");
    expect(row.getAttribute("status")).toBe("open");
    expect(row.style.marginLeft).toBe("4px");

    state.set({ items: [{ ...initial, status: "review", style: { backgroundColor: "green" } }] });
    state.set({ items: [{ ...initial, status: "done", value: "updated", checked: false, choice: "c",
      cx: 8, style: { color: "blue" } }] });
    root.flush();
    expect(row.getAttribute("status")).toBe("done");
    expect(row.style.color).toBe("blue");
    expect(row.style.marginLeft).toBe("");
    expect(row.style.getPropertyValue("--tone")).toBe("");
    expect(row.style.backgroundColor).toBe("");
    expect(input.value).toBe("updated");
    expect(select.value).toBe("c");
    expect(row.querySelector("circle")?.getAttribute("cx")).toBe("8");

    state.set({ items: [{ ...initial, status: null, style: null }] });
    root.flush();
    expect(row.hasAttribute("status")).toBe(false);
    expect(row.hasAttribute("style")).toBe(false);
    expect(checkbox.checked).toBe(true);
    expect(host.querySelector("section")).toBe(row);
  } finally {
    root.dispose();
  }
});

it.each(["innerHTML", "outerHTML", "srcDoc", "dangerouslySetInnerHTML", "onclick"])(
  "rejects %s in DOM rendering, SSR and hydration",
  (property) => {
    const view = jsx("div", { [property]: "example" });
    const host = document.createElement("main");
    const error = expect.objectContaining({ code: "UNSAFE_DOM_PROPERTY" });
    expect(() => render(view, host)).toThrowError(error);
    expect(() => renderToString(view)).toThrowError(error);
    host.innerHTML = "<div></div>";
    expect(() => hydrate(view, host)).toThrowError(error);
  }
);

it.each(["/issues?q=one&sort=asc", "#details", "https://example.com/", "mailto:help@example.com", "tel:+123"])(
  "preserves allowed href %s in DOM and SSR",
  (href) => {
    const view = <a href={href}>Open</a>;
    const host = document.createElement("main");
    const root = render(view, host);
    const fromServer = document.createElement("main");
    fromServer.innerHTML = renderToString(view);
    expect(host.querySelector("a")?.getAttribute("href")).toBe(href);
    expect(fromServer.querySelector("a")?.getAttribute("href")).toBe(href);
    root.dispose();
  }
);

it("rejects an unsupported URL scheme on shared DOM and SSR paths", () => {
  const dataURL = "data:text/plain,example";
  const host = document.createElement("main");
  const error = expect.objectContaining({ code: "UNSAFE_DOM_URL" });
  for (const view of [
    <a href={dataURL}>Open</a>,
    <img src={dataURL} />,
    <form action={dataURL} />,
    <object data={dataURL} />,
    <svg>{jsx("use", { "xlink:href": dataURL })}</svg>,
  ]) {
    expect(() => render(view, host)).toThrowError(error);
    expect(() => renderToString(view)).toThrowError(error);
    expect(host.childNodes).toHaveLength(0);
  }
});

it("keeps the last valid URL when a live update is rejected", () => {
  const state = createNexus({ state: { href: "/before" } });
  const $ = bind(state);
  const onError = vi.fn();
  const onClick = vi.fn((event: Event) => event.preventDefault());
  const host = document.createElement("main");
  const view = <a href={$.href} onClick={onClick}>Open</a>;
  host.innerHTML = renderToString(view, { hydration: true });
  const link = host.querySelector("a")!;
  const root = hydrate(view, host, { schedule: "manual", onError });

  state.set({ href: "data:text/plain,example" });
  root.flush();
  expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: "UNSAFE_DOM_URL" }));
  expect(link.getAttribute("href")).toBe("/before");
  expect(() => renderToString(view)).toThrowError(expect.objectContaining({ code: "UNSAFE_DOM_URL" }));

  state.set({ href: "/after" });
  root.flush();
  expect(link.getAttribute("href")).toBe("/after");
  link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  expect(onClick).toHaveBeenCalledOnce();
  root.dispose();
});

it("rejects a disallowed static URL before hydrating its props", () => {
  const host = document.createElement("main");
  host.innerHTML = '<a href="/before">Open</a>';
  expect(() =>
    hydrate(<a href="data:text/plain,example">Open</a>, host)
  ).toThrowError(expect.objectContaining({ code: "UNSAFE_DOM_URL" }));
  expect(host.querySelector("a")?.getAttribute("href")).toBe("/before");
});

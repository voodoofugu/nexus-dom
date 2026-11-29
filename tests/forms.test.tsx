/** @jsxImportSource nexus-dom */
import { describe, expect, it } from "vitest";
import { component, createApp, store } from "nexus-dom";
import { renderToString } from "nexus-dom/server";

function formValues(host: ParentNode) {
  return [
    ...Array.from(host.querySelectorAll("input"), (input) => input.value),
    ...Array.from(host.querySelectorAll("textarea"), (textarea) => textarea.value),
    ...Array.from(host.querySelectorAll("select"), (select) =>
      Array.from(select.selectedOptions, (option) => option.value)
    ),
  ];
}

describe("native forms", () => {
  it("initializes form values on the client and in server HTML", () => {
    const Choices = () => <><option value="a">A</option><option value="b">B</option></>;
    const text = "\n<&</textarea>";
    const view = (
      <form>
        <input defaultValue="draft" />
        <input type="checkbox" defaultChecked />
        <textarea value={text} />
        <textarea defaultValue="notes" />
        <select value="b"><optgroup label="Choices"><Choices /></optgroup></select>
        <select defaultValue="Alpha & Beta">
          <option value="a">A</option>
          <option>{" Alpha   & Beta "}</option>
        </select>
        <select multiple value={["a", "c"]}><Choices /><option value="c">C</option></select>
      </form>
    );
    const expected = ["draft", "on", text, "notes", ["b"], ["Alpha & Beta"], ["a", "c"]];
    const client = document.createElement("div");
    const app = createApp(view, client);
    expect(formValues(client)).toEqual(expected);
    expect(client.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    app.dispose();

    const server = document.createElement("div");
    server.innerHTML = renderToString(view, { hydration: true });
    const form = server.firstElementChild;
    expect(formValues(server)).toEqual(expected);
    expect(server.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    const hydrated = createApp();
    hydrated.hydrate(view, server);
    expect(server.firstElementChild).toBe(form);
    expect(formValues(server)).toEqual(expected);
    hydrated.dispose();
  });

  it("keeps edits made before hydration and applies later binding updates", () => {
    const model = store({
      state: { text: "saved", choice: "b", checked: true },
      acts: ({ set }) => ({
        edit: (event: Event) => set({ text: (event.currentTarget as HTMLInputElement).value }),
        replace: () => set({ text: "updated", choice: "c", checked: true }),
      }),
    });
    const View = component(({ $, acts }) => (
      <form>
        <input value={$.text} onInput={acts.edit} />
        <textarea value={$.text} />
        <input type="checkbox" checked={$.checked} />
        <select value={$.choice}>
          <option value="a">A</option>
          <option value="b">B</option>
          <option value="c">C</option>
        </select>
        <button type="button" onClick={acts.replace}>Replace</button>
        <output>{$.text}</output>
      </form>
    ), [model]);
    const host = document.body.appendChild(document.createElement("div"));
    const app = createApp();
    try {
      host.innerHTML = renderToString(<View />, { hydration: true });
      const input = host.querySelector("input")!;
      const textarea = host.querySelector("textarea")!;
      const select = host.querySelector("select")!;
      const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      input.focus();
      input.value = "draft";
      input.setSelectionRange(1, 3);
      textarea.value = "notes";
      select.value = "a";
      checkbox.checked = false;

      const root = app.hydrate(<View />, host, { schedule: "manual" });
      expect(host.querySelector("input")).toBe(input);
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
      expect(formValues(host)).toEqual(["draft", "on", "notes", ["a"]]);
      expect(checkbox.checked).toBe(false);
      expect(host.querySelector("output")?.textContent).toBe("saved");

      input.value = "next draft";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      root.flush();
      expect(host.querySelector("output")?.textContent).toBe("next draft");
      host.querySelector("button")!.click();
      root.flush();
      expect(formValues(host)).toEqual(["updated", "on", "updated", ["c"]]);
    } finally {
      app.dispose();
      host.remove();
    }
  });

  it("patches a tracked textarea and selects after updating the options", () => {
    const model = store({
      state: { value: "before" },
      acts: ({ set }) => ({ update: () => set({ value: "after" }) }),
    });
    const View = component(({ state, acts }) => (
      <form>
        <textarea defaultValue={state.value} />
        <select value={state.value}><option value={state.value}>{state.value}</option></select>
        <button type="button" onClick={acts.update}>Update</button>
      </form>
    ), [model]);
    const host = document.createElement("div");
    const app = createApp();
    const root = app.render(<View />, host, { schedule: "manual" });
    const textarea = host.querySelector("textarea");
    const select = host.querySelector("select");
    host.querySelector("button")!.click();
    root.flush();
    expect(host.querySelector("textarea")).toBe(textarea);
    expect(host.querySelector("select")).toBe(select);
    expect(formValues(host)).toEqual(["after", ["after"]]);
    app.dispose();
  });
});

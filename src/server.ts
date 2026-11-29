import { isLiveValue, createMutableLiveItem } from "./live.js";
import { resolveRowKeys } from "./row-identity.js";
import { Owner, withOwner } from "./owner.js";
import { createStoreViewRegistry } from "./store-view.js";
import { nexusDOMError } from "./errors.js";
import { runDisposal, throwAfterDisposal } from "./disposal.js";
import { checkedDOMValue, isEventProperty } from "./dom-prop-policy.js";
import { hasTextareaValue, selectionValues } from "./forms.js";
import { hydrationText } from "./hydration-markers.js";
import { serializeHydrationState } from "./hydration-state.js";
import type { Renderable, VNode } from "./types.js";

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***ServerRenderOptions***:
 * configures the root ID prefix and hydration output for `renderToString`.
 */
export interface ServerRenderOptions {
  idPrefix?: string;
  /** Emits markers, the root ID prefix and store snapshots for hydration. */
  hydration?: boolean;
}

const voidElements = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
  "meta", "param", "source", "track", "wbr",
]);
const elementNamePattern = /^[A-Za-z][A-Za-z0-9._:-]*$/;
const attributeNamePattern = /^[A-Za-z_:][A-Za-z0-9:._-]*$/;

const escapeText = (value: unknown) =>
  String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

const escapeAttribute = (value: unknown) =>
  escapeText(value).replaceAll('"', "&quot;");

const attributeName = (name: string) =>
  name === "className" ? "class" : name === "htmlFor" ? "for" : name;

const readValue = (value: unknown) => isLiveValue(value) ? value.get() : value;

interface SelectOptions {
  values: Set<string>;
  multiple: boolean;
}

const styleText = (value: Record<string, unknown>) =>
  Object.entries(value)
    .filter(([, item]) => item !== null && item !== undefined && item !== false)
    .map(([name, item]) =>
      `${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}:${String(item)}`
    )
    .join(";");

/**---
 * ## ![logo](https://raw.githubusercontent.com/voodoofugu/nexus-dom/main/src/assets/nexus-dom-logo.svg)
 * ### ***renderToString***:
 * renders JSX to an HTML string without a browser DOM.
 * @description
 * Each call resolves its own lazy stores. Set `hydration: true`
 * to include the markers, root ID prefix and store snapshots the client uses.
 * @param view JSX, a live value or another renderable value.
 * @param options hydration output and the root ID prefix.
 * @returns the serialized HTML fragment.
 * @example
 * ```tsx
 * import { renderToString } from "nexus-dom/server";
 * const html = renderToString(<App />, { hydration: true, idPrefix: "app" });
 * ```
 */
export function renderToString(
  view: Renderable,
  options: ServerRenderOptions = {}
) {
  const storeViews = createStoreViewRegistry({ runSetup: false });
  const idPrefix = options.idPrefix ?? "ssr";
  const root = new Owner(undefined, true, idPrefix);

  const render = (current: Renderable, owner: Owner, selection?: SelectOptions): string => {
    if (
      current === null ||
      current === undefined ||
      current === false ||
      current === true
    ) return "";
    if (Array.isArray(current)) {
      return current.map((child) => render(child, owner, selection)).join("");
    }
    if (isLiveValue(current)) {
      const value = escapeText(current.get());
      return options.hydration ? hydrationText(value) : value;
    }
    if (typeof current !== "object") return escapeText(current);

    const vnode = current as VNode;
    if (vnode.kind === "component") {
      const componentOwner = new Owner(owner);
      return render(withOwner(componentOwner, () => vnode.type(vnode.props)), componentOwner, selection);
    }
    if (vnode.kind === "store-view") {
      return render(storeViews.resolve(vnode), owner, selection);
    }
    if (vnode.kind === "tracked-view") {
      const branchOwner = new Owner(
        owner,
        true,
        owner.reserveIdSegment("t")
      );
      const view = vnode.track ? vnode.track().value : vnode.project(vnode.source.get());
      return render(view, branchOwner, selection);
    }
    if (vnode.kind === "fragment") {
      return render(vnode.props.children as Renderable, owner, selection);
    }
    if (vnode.kind === "dynamic") {
      const branchOwner = new Owner(
        owner,
        true,
        owner.reserveIdSegment("d")
      );
      return render(vnode.project(vnode.source.get()), branchOwner, selection);
    }
    if (vnode.kind === "keyed") {
      const regionId = owner.reserveIdSegment("l");
      const items = vnode.source.get();
      let nextSlot = 0;
      const keys = resolveRowKeys(items, () => ({ slot: nextSlot++ }));
      return keys
        .map((key, index) => {
          const rowOwner = new Owner(
            owner,
            true,
            owner.keyedIdSegment(regionId, key)
          );
          const { live, row } = createMutableLiveItem<unknown, unknown>(items[index], rowOwner);
          return render(vnode.project(live, row), rowOwner, selection);
        })
        .join("");
    }
    if (vnode.kind === "error-boundary") {
      const boundaryOwner = new Owner(owner);
      const branchId = boundaryOwner.reserveIdSegment("b");
      const childOwner = new Owner(boundaryOwner, true, branchId);
      const branchSelection = selection && { ...selection, values: new Set(selection.values) };
      try {
        const html = render(vnode.children, childOwner, branchSelection);
        if (branchSelection) selection!.values = branchSelection.values;
        return html;
      } catch (error) {
        childOwner.dispose();
        const fallback = typeof vnode.fallback === "function"
          ? vnode.fallback(error, () => {})
          : vnode.fallback;
        const fallbackOwner = new Owner(boundaryOwner, true, branchId);
        return render(fallback, fallbackOwner, selection);
      }
    }

    if (!elementNamePattern.test(vnode.type)) {
      throw nexusDOMError(
        "INVALID_SERVER_ELEMENT",
        `Cannot serialize the element name ${JSON.stringify(vnode.type)}.`
      );
    }

    const { type, props } = vnode;
    const textareaValue = hasTextareaValue(type, props);
    const valueProperty = "value" in props ? "value" : "defaultValue";
    const isSelect = type === "select";
    const isOption = type === "option";
    let optionValue: unknown;
    let attributes = "";
    for (const [rawName, rawValue] of Object.entries(vnode.props)) {
      if (
        rawName === "children" ||
        rawName === "key" ||
        rawName === "ref" ||
        isEventProperty(rawName) ||
        ((textareaValue || isSelect) && (rawName === "value" || rawName === "defaultValue")) ||
        (isOption && selection && rawName === "selected")
      ) continue;
      let name = attributeName(rawName);
      let value = checkedDOMValue(type, rawName, readValue(rawValue));
      if (type === "input") {
        if (rawName === "defaultValue") {
          if ("value" in props) continue;
          name = "value";
        }
        if (rawName === "defaultChecked") {
          if ("checked" in props) continue;
          name = "checked";
        }
        if (name === "value" && value != null && typeof value !== "function") value = String(value);
      }
      if (isOption && name === "value") {
        optionValue = value;
        if (value != null && typeof value !== "function") value = String(value);
      }
      if (
        value === null ||
        value === undefined ||
        value === false ||
        typeof value === "function"
      ) continue;
      if (!attributeNamePattern.test(name)) {
        throw nexusDOMError(
          "INVALID_SERVER_ATTRIBUTE",
          `Cannot serialize the attribute name ${JSON.stringify(name)}.`
        );
      }
      if (value === true) {
        attributes += ` ${name}`;
      } else if (name === "style" && typeof value === "object") {
        const serialized = styleText(value as Record<string, unknown>);
        if (serialized) attributes += ` style="${escapeAttribute(serialized)}"`;
      } else {
        attributes += ` ${name}="${escapeAttribute(value)}"`;
      }
    }
    if (voidElements.has(type)) return `<${type}${attributes}>`;
    if (textareaValue) {
      const text = escapeText(readValue(props[valueProperty]) ?? "");
      // The HTML parser consumes the first newline in a textarea.
      return `<textarea${attributes}>${text.startsWith("\n") ? "\n" : ""}${text}</textarea>`;
    }
    let childSelection = selection;
    if (isSelect) {
      const multiple = Boolean(readValue(props.multiple));
      childSelection = valueProperty in props
        ? { multiple, values: new Set([...selectionValues(readValue(props[valueProperty]), multiple)].map(escapeText)) }
        : undefined;
    }
    const children = render(props.children as Renderable, owner, childSelection);
    if (isOption && selection) {
      // A valueless option uses its text with ASCII whitespace collapsed.
      const value = optionValue == null || typeof optionValue === "function"
        ? children.replace(/<[^>]*>/g, "").replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "")
        : escapeText(optionValue);
      if (selection.values.has(value)) {
        attributes += " selected";
        if (!selection.multiple) selection.values.delete(value);
      }
    }
    return `<${type}${attributes}>${children}</${type}>`;
  };

  const dispose = () => runDisposal((attempt) => {
    attempt(storeViews.dispose);
    attempt(() => root.dispose());
  });
  let html: string;
  try {
    html = render(view, root);
    if (options.hydration) html += serializeHydrationState(storeViews.snapshots(), idPrefix);
  } catch (error) {
    throwAfterDisposal(error, dispose);
  }
  dispose();
  return html;
}

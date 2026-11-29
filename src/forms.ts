export function hasTextareaValue(type: string, props: Record<string, unknown>) {
  return type === "textarea" && ("value" in props || "defaultValue" in props);
}

export function selectionValues(value: unknown, multiple: boolean) {
  return new Set(multiple && Array.isArray(value) ? value.map(String) : [String(value ?? "")]);
}

export function defaultSelectedOptions(select: HTMLSelectElement) {
  const options = Array.from(select.options);
  const defaults = options.filter((option) => option.defaultSelected);
  if (select.multiple) return defaults;
  if (defaults.length) return defaults.slice(-1);
  if (select.size > 1) return [];
  const first = options.find((option) => !option.disabled &&
    !(option.parentElement?.localName === "optgroup" && option.parentElement.hasAttribute("disabled"))
  );
  return first ? [first] : [];
}

export function hasEditedValue(element: Element, property: string) {
  if (property === "checked" && element.localName === "input") {
    const input = element as HTMLInputElement;
    return input.checked !== input.defaultChecked;
  }
  if (property !== "value") return false;
  if (element.localName === "input" || element.localName === "textarea") {
    const field = element as HTMLInputElement | HTMLTextAreaElement;
    return field.value !== field.defaultValue;
  }
  if (element.localName === "select") {
    const select = element as HTMLSelectElement;
    const defaults = defaultSelectedOptions(select);
    const selected = select.selectedOptions;
    return selected.length !== defaults.length ||
      defaults.some((option, index) => option !== selected[index]);
  }
  return false;
}

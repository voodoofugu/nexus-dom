import { existsSync } from "node:fs";
import { chromium } from "playwright-core";

const executablePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].find((path) => path && existsSync(path));
const browser = await chromium.launch(executablePath ? { executablePath } : {});

try {
  const page = await browser.newPage();
  const result = await page.evaluate(() => {
    const unsupported = Symbol("unsupported clone pair");

    function snapshot(value) {
      try {
        return structuredClone(value);
      } catch {
        return Array.isArray(value) ? value.slice() : { ...value };
      }
    }

    function nativePair(source) {
      return [snapshot(source), snapshot(source)];
    }

    function guardedPair(source) {
      const seen = new Set();

      function copyInto(source, first, second) {
        if (seen.has(source)) throw unsupported;
        seen.add(source);
        const keys = Object.keys(source);
        const isArray = Array.isArray(source);
        if (isArray && keys.length !== source.length) throw unsupported;

        for (const [index, key] of keys.entries()) {
          if (key === "__proto__" || (isArray && key !== String(index))) throw unsupported;
          const descriptor = Object.getOwnPropertyDescriptor(source, key);
          if (!descriptor || !("value" in descriptor)) throw unsupported;
          const { value } = descriptor;
          if (value === null || typeof value !== "object") {
            if (typeof value === "symbol" || typeof value === "function") throw unsupported;
            first[key] = second[key] = value;
            continue;
          }
          const array = Array.isArray(value);
          const proto = Object.getPrototypeOf(value);
          if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) {
            throw unsupported;
          }
          const left = array ? new Array(value.length) : {};
          const right = array ? new Array(value.length) : {};
          first[key] = left;
          second[key] = right;
          copyInto(value, left, right);
        }
      }

      try {
        if (source === null || Object.getPrototypeOf(source) !== Object.prototype) throw unsupported;
        const first = {};
        const second = {};
        copyInto(source, first, second);
        return [first, second];
      } catch (error) {
        if (error !== unsupported) throw error;
        return nativePair(source);
      }
    }

    const proxy = new Proxy({ value: 1 }, {});
    const timings = [];
    for (const count of [1_000, 10_000]) {
      const source = {
        rows: Array.from({ length: count }, (_, id) => ({ id, label: `Row ${id}` })),
      };
      const cases = [nativePair, guardedPair];
      const samples = [[], []];
      for (const copy of cases) {
        const [initial, live] = copy(source);
        live.rows[0].label = "updated";
        if (initial.rows[0].label !== "Row 0" || source.rows[0].label !== "Row 0") {
          throw new Error("The snapshots must be independent");
        }
      }
      for (let pass = -6; pass < 32; pass++) {
        for (const variant of pass % 2 ? [1, 0] : [0, 1]) {
          const start = performance.now();
          for (let trial = 0; trial < 10; trial++) cases[variant](source);
          if (pass >= 0) samples[variant].push((performance.now() - start) / 10);
        }
      }
      const median = (values) => values.sort((left, right) => left - right)[16].toFixed(2);
      timings.push({ count, native_ms: median(samples[0]), guarded_ms: median(samples[1]) });
    }

    return {
      timings,
      preservesProxy: {
        native: nativePair({ proxy })[0].proxy === proxy,
        guarded: guardedPair({ proxy })[0].proxy === proxy,
      },
    };
  });

  console.table(result.timings);
  console.log("Nested proxy reference retained:", result.preservesProxy);
} finally {
  await browser.close();
}

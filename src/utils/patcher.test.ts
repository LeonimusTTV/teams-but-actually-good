import { beforeEach, describe, expect, test } from "bun:test";
import type { Patch } from "../interface";
import type { AnyModuleFactory } from "../types/modules";
import {
  applyPatches,
  factoryToExpression,
  getBrokenPlugins,
  getPatchStatuses,
  resetPatchStatuses,
} from "./patcher";

// In tests a plain indirect eval is enough
const evaluate = (code: string) => (0, eval)(code) as AnyModuleFactory;

function run(factory: AnyModuleFactory) {
  const module = { id: 1, exports: {} as Record<string, unknown> };
  factory(module, module.exports, null);
  return module.exports;
}

// Silence the patcher logs
console.info = () => {};
console.warn = () => {};
console.error = () => {};

const original: AnyModuleFactory = function (_module, exports) {
  exports.a = "A";
  exports.b = "B";
};

beforeEach(() => resetPatchStatuses());

describe("factoryToExpression", () => {
  test("handles classic functions and arrow functions", () => {
    expect(factoryToExpression(original).startsWith("0,function(")).toBe(true);
    const arrow: AnyModuleFactory = (_m, e) => {
      e.x = 1;
    };
    expect(factoryToExpression(arrow).startsWith("0,(")).toBe(true);
  });
});

describe("applyPatches", () => {
  test("applies a matching patch", () => {
    const patches: Patch[] = [
      {
        find: 'exports.a = "A"',
        replacement: { match: '"A"', replace: '"patched"' },
        plugin: "P1",
      },
    ];
    const { factory, wasPatched } = applyPatches(1, original, patches, evaluate);
    expect(wasPatched).toBe(true);
    expect(run(factory)).toEqual({ a: "patched", b: "B" });
  });

  test("ignores patches whose find does not match", () => {
    const patches: Patch[] = [
      {
        find: "not in this module",
        replacement: { match: '"A"', replace: '"patched"' },
        plugin: "P1",
      },
    ];
    const { factory, wasPatched } = applyPatches(1, original, patches, evaluate);
    expect(wasPatched).toBe(false);
    expect(factory).toBe(original);
    expect(getPatchStatuses()).toHaveLength(0);
  });

  test("keeps earlier successful replacements when the last one fails", () => {
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: { match: '"A"', replace: '"from P1"' },
        plugin: "P1",
      },
      {
        find: "exports.b",
        // Produces invalid JavaScript
        replacement: { match: '"B"', replace: '"broken' },
        plugin: "P2",
      },
    ];
    const { factory, wasPatched } = applyPatches(1, original, patches, evaluate);
    expect(wasPatched).toBe(true);
    // Before the fix, the factory went back to the original and P1 was lost
    expect(run(factory)).toEqual({ a: "from P1", b: "B" });
  });

  test("a failed replacement does not leak into the next one", () => {
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: [
          { match: '"A"', replace: '"broken' },
          { match: '"B"', replace: '"second"' },
        ],
        plugin: "P1",
      },
    ];
    const { factory } = applyPatches(1, original, patches, evaluate);
    expect(run(factory)).toEqual({ a: "A", b: "second" });
  });

  test("replaces $self with the plugin reference", () => {
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: { match: '"A"', replace: "$self.value" },
        plugin: "MyPlugin",
      },
    ];
    const g = globalThis as unknown as {
      window?: unknown;
      __TEAMS_PLUGINS__?: unknown;
    };
    g.window = globalThis;
    g.__TEAMS_PLUGINS__ = { MyPlugin: { value: 42 } };
    const { factory } = applyPatches(1, original, patches, evaluate);
    expect(run(factory)).toEqual({ a: 42, b: "B" });
  });

  test("resets lastIndex of global regexes", () => {
    const find = /exports\.a/g;
    const patches: Patch[] = [
      {
        find,
        replacement: { match: /"A"/g, replace: '"x"' },
        plugin: "P1",
      },
    ];
    applyPatches(1, original, patches, evaluate);
    const { wasPatched } = applyPatches(2, original, patches, evaluate);
    expect(wasPatched).toBe(true);
  });
});

describe("broken plugin detection", () => {
  test("flags a replacement that matched but never applied", () => {
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: { match: "something Teams renamed", replace: "x" },
        plugin: "Broken",
      },
      {
        find: "exports.a",
        replacement: { match: '"A"', replace: '"ok"' },
        plugin: "Healthy",
      },
    ];
    applyPatches(1, original, patches, evaluate);
    const broken = getBrokenPlugins();
    expect([...broken.keys()]).toEqual(["Broken"]);
  });

  test("a generic find that applied once is not broken", () => {
    const other: AnyModuleFactory = function (_m, exports) {
      exports.a = "other";
    };
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: { match: '"A"', replace: '"ok"' },
        plugin: "Generic",
      },
    ];
    applyPatches(1, original, patches, evaluate);
    applyPatches(2, other, patches, evaluate);
    expect(getBrokenPlugins().size).toBe(0);
    const [status] = getPatchStatuses();
    expect(status.matched).toBe(2);
    expect(status.applied).toBe(1);
    expect(status.noEffect).toBe(1);
  });

  test("records evaluation errors", () => {
    const patches: Patch[] = [
      {
        find: "exports.a",
        replacement: { match: '"A"', replace: '"broken' },
        plugin: "Syntax",
      },
    ];
    applyPatches(1, original, patches, evaluate);
    const [status] = getPatchStatuses();
    expect(status.errors).toHaveLength(1);
    expect(getBrokenPlugins().has("Syntax")).toBe(true);
  });
});

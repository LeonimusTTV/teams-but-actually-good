import type { Patch, PatchReplacement } from "../interface";
import type { AnyModuleFactory } from "../types/modules";
import easyLogger from "./easy-logger";

/**
 * Turns patched source code into a module factory.
 * In Teams this injects a <script> (CSP blocks eval), in tests it can be a plain eval.
 * Must throw if the code cannot be evaluated.
 */
export type FactoryEvaluator = (
  code: string,
  moduleId: PropertyKey,
) => AnyModuleFactory;

/** Runtime status of one replacement, across every module its patch matched. */
export interface ReplacementStatus {
  plugin: string;
  find: string;
  match: string;
  /** Modules where the patch's find matched, so this replacement was tried */
  matched: number;
  /** Modules where the replacement was applied and evaluated successfully */
  applied: number;
  /** Modules where the match regex/string changed nothing */
  noEffect: number;
  /** Evaluation errors (most of the time a syntax error in the replace string) */
  errors: string[];
}

const replacementStatus = new Map<PatchReplacement, ReplacementStatus>();
const statusListeners = new Set<(status: ReplacementStatus) => void>();

function getStatus(patch: Patch, replacement: PatchReplacement) {
  let status = replacementStatus.get(replacement);
  if (!status) {
    status = {
      plugin: patch.plugin ?? "unknown",
      find: String(patch.find),
      match: String(replacement.match),
      matched: 0,
      applied: 0,
      noEffect: 0,
      errors: [],
    };
    replacementStatus.set(replacement, status);
  }
  return status;
}

function emit(status: ReplacementStatus) {
  for (const listener of statusListeners) {
    try {
      listener(status);
    } catch (error) {
      console.error(error);
    }
  }
}

/** Called every time a replacement status changes (match, success, failure). */
export function onPatchStatusChange(
  listener: (status: ReplacementStatus) => void,
): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function getPatchStatuses(): ReplacementStatus[] {
  return [...replacementStatus.values()];
}

/**
 * A replacement is considered broken when its patch found a module but the
 * replacement never managed to apply on any of them. A replacement that applied
 * once is fine even if it had no effect elsewhere (generic finds).
 */
export function isReplacementBroken(status: ReplacementStatus): boolean {
  return status.matched > 0 && status.applied === 0;
}

/** Plugin name → broken replacements of that plugin */
export function getBrokenPlugins(): Map<string, ReplacementStatus[]> {
  const broken = new Map<string, ReplacementStatus[]>();
  for (const status of replacementStatus.values()) {
    if (!isReplacementBroken(status)) continue;
    const list = broken.get(status.plugin) ?? [];
    list.push(status);
    broken.set(status.plugin, list);
  }
  return broken;
}

/** Test helper */
export function resetPatchStatuses() {
  replacementStatus.clear();
}

/** Normalises a factory's source so it can be evaluated as an expression. */
export function factoryToExpression(factory: AnyModuleFactory): string {
  const source = String(factory);
  const isArrowFunction = source.startsWith("(");
  // Prepend "0," to make it a valid expression for eval
  return (
    "0," +
    (!isArrowFunction ? "function" : "") +
    source.slice(source.indexOf("("))
  );
}

function findMatches(find: Patch["find"], code: string): boolean {
  if (typeof find === "string") return code.includes(find);
  if (find.global) find.lastIndex = 0;
  return find.test(code);
}

/**
 * Applies every patch whose `find` matches the module source.
 *
 * Each replacement is evaluated on its own: if one fails, the code and factory
 * stay as they were after the last successful replacement, so the work of the
 * other replacements (and other plugins) on this module is kept.
 */
export function applyPatches(
  moduleId: PropertyKey,
  originalFactory: AnyModuleFactory,
  patches: Patch[],
  evaluate: FactoryEvaluator,
): { factory: AnyModuleFactory; wasPatched: boolean } {
  let code = factoryToExpression(originalFactory);
  let patchedFactory = originalFactory;
  let wasPatched = false;

  for (const patch of patches) {
    if (!findMatches(patch.find, code)) continue;

    const patchPlugin = patch.plugin;
    easyLogger(
      "info",
      `Module ${String(moduleId)} matches patch from ${patchPlugin}: ${patch.find}`,
    );

    const replacements = Array.isArray(patch.replacement)
      ? patch.replacement
      : [patch.replacement];

    for (const replacement of replacements) {
      const status = getStatus(patch, replacement);
      status.matched++;

      if (typeof replacement.match !== "string" && replacement.match.global) {
        replacement.match.lastIndex = 0;
      }

      // Replace $self with plugin reference if patch has a plugin name
      let replaceString = replacement.replace;
      if (patchPlugin) {
        replaceString = replaceString.replace(
          /\$self/g,
          `window.__TEAMS_PLUGINS__["${patchPlugin}"]`,
        );
      }

      const newCode = code.replace(replacement.match, replaceString);

      if (newCode === code) {
        status.noEffect++;
        easyLogger(
          "warn",
          `Patch from ${patchPlugin || "unknown"} had no effect on module ${String(moduleId)}, replacement match: ${replacement.match}, replacement string: ${JSON.stringify(replaceString)}`,
        );
        emit(status);
        continue;
      }

      try {
        patchedFactory = evaluate(newCode, moduleId);
        code = newCode;
        wasPatched = true;
        status.applied++;
        easyLogger(
          "info",
          `✓ Successfully patched module ${String(moduleId)} with ${patchPlugin || "patch"}`,
        );
      } catch (error) {
        // Keep code and patchedFactory from the last successful replacement
        const message = error instanceof Error ? error.message : String(error);
        status.errors.push(`module ${String(moduleId)}: ${message}`);
        easyLogger(
          "error",
          `Failed to apply patch from ${patchPlugin || "unknown"} to module ${String(moduleId)}:`,
          message,
        );
      }
      emit(status);
    }
  }

  return { factory: patchedFactory, wasPatched };
}

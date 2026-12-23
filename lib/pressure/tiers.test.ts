import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { fileURLToPath } from "url";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { runDataQuality } from "../data-quality.js";
import { loadPressureTiersFromDisk } from "../drawtab-loader-node.js";
import { PressureTiersFileSchema, type PressureTierScale } from "../schemas.js";
import { pressureTierOf } from "./tiers.js";

const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "data");
const scales = loadPressureTiersFromDisk(dataDir);
const scale = (metric: "IAF" | "MAX") => scales.find((s) => s.Metric === metric)!;
const labelOf = (metric: "IAF" | "MAX", force: number) => pressureTierOf(scale(metric), force)?.Label;

describe("pressure-tiers.json", () => {
  it("passes its schema", () => {
    expect(v.safeParse(PressureTiersFileSchema, { PressureTiers: scales }).issues).toBeUndefined();
  });

  it.each([
    ["IAF", 0, "S+"], ["IAF", 0.99, "S+"], ["IAF", 1, "S"], ["IAF", 2, "A"], ["IAF", 4, "B"],
    ["IAF", 6, "C"], ["IAF", 10, "D"], ["IAF", 12.99, "D"], ["IAF", 13, "F"],
    ["MAX", 0, "F"], ["MAX", 99.9, "F"], ["MAX", 100, "D"], ["MAX", 200, "C"], ["MAX", 300, "B"],
    ["MAX", 400, "A"], ["MAX", 500, "S"], ["MAX", 899, "S"], ["MAX", 900, "X"],
  ] as const)("%s %d gf is %s", (metric, force, label) => {
    expect(labelOf(metric, force)).toBe(label);
  });

  it("has no tier for a negative or missing reading", () => {
    expect(labelOf("IAF", -1)).toBeUndefined();
    expect(labelOf("IAF", NaN)).toBeUndefined();
  });
});

describe("pressure tier validation", () => {
  const broken = (edit: (scales: PressureTierScale[]) => void) => {
    const copy = structuredClone(scales);
    edit(copy);
    return v.safeParse(PressureTiersFileSchema, { PressureTiers: copy }).issues?.map((i) => i.message);
  };

  it.each([
    ["a gap", (s: PressureTierScale[]) => { s[0].Tiers[1].Min = 1.5; }, "each tier must start where the previous one ends"],
    ["a first tier above 0", (s: PressureTierScale[]) => { s[0].Tiers[0].Min = 0.5; }, "the first tier must start at 0"],
    ["a closed last tier", (s: PressureTierScale[]) => { s[0].Tiers.at(-1)!.Max = 20; }, "the last tier must have no upper limit (Max: null)"],
    ["a repeated label", (s: PressureTierScale[]) => { s[0].Tiers[1].Label = "S+"; }, "tier labels must be unique"],
    ["a missing metric", (s: PressureTierScale[]) => { s.pop(); }, "IAF and MAX must each appear exactly once"],
  ])("rejects %s", (_, edit, message) => {
    expect(broken(edit)).toContain(message);
  });

  it("is reported by the data-quality run", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tiers-"));
    try {
      fs.mkdirSync(path.join(dir, "reference"));
      const copy = structuredClone(scales);
      copy[1].Tiers[2].Min = 250;
      fs.writeFileSync(path.join(dir, "reference", "pressure-tiers.json"), JSON.stringify({ PressureTiers: copy }));
      expect(runDataQuality(dir).filter((i) => i.file === "pressure-tiers.json")).toEqual([
        {
          file: "pressure-tiers.json",
          entityId: "",
          field: "PressureTiers.1.Tiers",
          issue: "each tier must start where the previous one ends",
        },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});

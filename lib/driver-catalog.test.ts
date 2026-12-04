// @vitest-environment node
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { safeParse } from "valibot";
import { createDiskDataSet } from "./dataset-node.js";
import { DRIVER_FIELDS } from "./entities/driver-fields.js";
import { DriverSchema } from "./schemas.js";

const dataDir = fileURLToPath(new URL("../data", import.meta.url));

describe("manufacturer driver collections", () => {
  it("loads Windows, macOS and Linux for both manufacturers", async () => {
    const ds = createDiskDataSet({ dataDir });
    const drivers = await ds.Drivers.toArray();
    for (const brand of ["HUION", "XPPEN"]) {
      const rows = drivers.filter((driver) => driver.Brand === brand);
      expect(new Set(rows.map((d) => d.OSFamily))).toEqual(new Set(["WINDOWS", "MACOS", "LINUX"]));
      expect(new Set(rows.map((d) => d.DriverUID)).size).toBe(rows.length);
      expect(rows.every((d) => d.SourceURL?.startsWith("https://"))).toBe(true);
    }
    expect(drivers.some((d) => d.Brand === "WACOM" && d.DriverURLWacom.startsWith("https://"))).toBe(true);
    expect(DRIVER_FIELDS.find((f) => f.key === "OSFamily")?.enumValues).toContain("LINUX");
    const linux = drivers.find((d) => d.OSFamily === "LINUX")!;
    expect(DRIVER_FIELDS.find((f) => f.key === "DriverName")?.getValue(linux)).toMatch(/ for Linux$/);
  });
});


describe("driver release date evidence", () => {
  it("preserves date values for sorting but distinguishes estimates and availability bounds", async () => {
    const drivers = await createDiskDataSet({ dataDir }).Drivers.toArray();
    const field = DRIVER_FIELDS.find((f) => f.key === "ReleaseDate")!;
    const cases = [
      ["6.3.21-7_WINDOWS", "DOCUMENTED", "2017-03-29", "2017-03-29"],
      ["6.1.4-3_WINDOWS", "ESTIMATED", "2010-02-17", "~2010-02-17"],
      ["6.4.15-1_MACOS", "KNOWN_BY", "2026-10-07", "By 2026-10-07"],
    ] as const;
    for (const [uid, evidence, date, display] of cases) {
      const row = drivers.find((driver) => driver.DriverUID === uid)!;
      expect(row.ReleaseDateEvidence).toBe(evidence);
      expect(row.SourceURL).toMatch(/^https:\/\//);
      expect(field.getValue(row)).toBe(date);
      expect(field.getDisplayValue?.(row)).toBe(display);
      expect(safeParse(DriverSchema, row).success).toBe(true);
    }
  });

  it("requires a date and source when tagged, and accepts legacy blank dates", async () => {
    const drivers = await createDiskDataSet({ dataDir }).Drivers.toArray();
    const row = drivers.find((driver) => driver.DriverUID === "6.3.30-1_WDC_MACOS")!;
    expect(row.ReleaseDate).toBe("");
    expect(row.ReleaseDateEvidence).toBeUndefined();
    expect(safeParse(DriverSchema, row).success).toBe(true);
    const tagged = { ...row, ReleaseDateEvidence: "KNOWN_BY", SourceURL: "https://example.com/source" };
    expect(safeParse(DriverSchema, tagged).success).toBe(false);
    expect(safeParse(DriverSchema, { ...tagged, ReleaseDate: "2018-05-31", SourceURL: "" }).success).toBe(false);
  });
});

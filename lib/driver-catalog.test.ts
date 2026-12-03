// @vitest-environment node
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createDiskDataSet } from "./dataset-node.js";
import { DRIVER_FIELDS } from "./entities/driver-fields.js";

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

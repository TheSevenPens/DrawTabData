// Checks that span collections: duplicate inventory ids, orphan references
// between families / pens / tablets / pen-compat / pressure sessions, and the
// brands.json vs BRANDS drift check (#39). IncludedPen, inventory references
// and session ids have their own data-quality-*.test.ts files.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatDataJson } from "./data-json.js";
import { runDataQuality } from "./data-quality.js";
import { BRANDS } from "./loader-shared.js";

let dataDir: string;
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dq-cross-"));
});
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

function put(rel: string, value: unknown) {
  const abs = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, formatDataJson(value));
}

/** "entityId field: issue (value)" for issues whose text matches `pattern`. */
const issues = (pattern: RegExp) =>
  runDataQuality(dataDir)
    .filter((i) => pattern.test(i.issue))
    .map((i) => `${i.entityId} ${i.field}: ${i.issue}${i.value ? ` (${i.value})` : ""}`);

// A small consistent world the tests then break one reference at a time.
function world() {
  put("tablets/WACOM-tablets.json", {
    DrawingTablets: [
      {
        Meta: { EntityId: "wacom.tablet.pth660" },
        Model: { Brand: "WACOM", Id: "PTH-660", Family: "wacom.tabletfamily.wacomintuosprogen2" },
      },
    ],
  });
  put("tablet-families/WACOM-tablet-families.json", {
    TabletFamilies: [{ EntityId: "wacom.tabletfamily.wacomintuosprogen2" }],
  });
  put("pens/WACOM-pens.json", {
    Pens: [{ EntityId: "wacom.pen.kp504e", Brand: "WACOM", PenId: "KP-504E", PenFamily: "wacom.penfamily.wacom_kpgen2" }],
  });
  put("pen-families/WACOM-pen-families.json", { PenFamilies: [{ EntityId: "wacom.penfamily.wacom_kpgen2" }] });
  put("pen-compat/WACOM-pen-compat.json", { PenCompat: [{ Brand: "WACOM", PenId: "KP-504E", TabletIds: ["PTH-660"] }] });
}

describe("runInventoryDuplicateCheck", () => {
  const dup = /duplicate InventoryId/;

  it("flags an InventoryId used twice in one collection", () => {
    put("inventory/sevenpens-pens.json", {
      InventoryPens: [
        { InventoryId: "WAP.0075", PenEntityId: "wacom.pen.kp504e" },
        { InventoryId: "WAP.0075", PenEntityId: "wacom.pen.kp503e" },
      ],
    });
    expect(issues(dup)).toEqual([
      "WAP.0075 InventoryId: duplicate InventoryId (also in sevenpens-pens.json) (wacom.pen.kp503e)",
    ]);
  });

  it("exempts UNASSIGNED, and checks pens and tablets as separate namespaces", () => {
    put("inventory/sevenpens-pens.json", {
      InventoryPens: [
        { InventoryId: "UNASSIGNED", PenEntityId: "wacom.pen.kp504e" },
        { InventoryId: "UNASSIGNED", PenEntityId: "wacom.pen.kp503e" },
        { InventoryId: "X.0001", PenEntityId: "wacom.pen.kp504e" },
      ],
    });
    put("inventory/sevenpens-tablets.json", {
      InventoryTablets: [{ InventoryId: "X.0001", TabletEntityId: "wacom.tablet.pth660" }],
    });
    expect(issues(dup)).toEqual([]);
  });
});

describe("runCrossEntityChecks orphan references", () => {
  const orphan = /references unknown/;

  it("a consistent dataset has none", () => {
    world();
    expect(issues(orphan)).toEqual([]);
  });

  it("Model.Family and PenFamily must name a family", () => {
    world();
    fs.rmSync(path.join(dataDir, "tablet-families"), { recursive: true });
    fs.rmSync(path.join(dataDir, "pen-families"), { recursive: true });
    expect(issues(orphan)).toEqual([
      "wacom.tablet.pth660 Model.Family: references unknown TabletFamily (wacom.tabletfamily.wacomintuosprogen2)",
      "wacom.pen.kp504e PenFamily: references unknown PenFamily (wacom.penfamily.wacom_kpgen2)",
    ]);
  });

  it("rejects a compatibility row when the pen ID exists under a different brand only", () => {
    world();
    put("pen-compat/UGEE-pen-compat.json", {
      PenCompat: [{ Brand: "UGEE", PenId: "KP-504E", TabletIds: ["PTH-660"] }],
    });
    expect(issues(/pen-compat references unknown pen/)).toEqual([
      "KP-504E PenId: pen-compat references unknown pen (KP-504E)",
    ]);
  });

  it("pen-compat must name a real PenId and real tablet Model.Ids", () => {
    world();
    put("pen-compat/WACOM-pen-compat.json", {
      PenCompat: [{ Brand: "WACOM", PenId: "KP-503E", TabletIds: ["PTH-660", "PTH-651"] }],
    });
    expect(issues(orphan)).toEqual([
      "KP-503E PenId: pen-compat references unknown pen (KP-503E)",
      "KP-503E TabletIds: pen-compat references unknown tablet (PTH-651)",
    ]);
  });

  it("a pressure session must name a real pen, tablet and pen family", () => {
    world();
    put("pressure-response/WACOM-pressure-response.json", {
      PressureResponse: [
        {
          EntityId: "wacom.session.wap.0001_2024-09-02",
          Brand: "WACOM",
          InventoryId: "WAP.0001",
          Date: "2024-09-02",
          PenEntityId: "wacom.pen.nope",
          TabletEntityId: "wacom.tablet.nope",
          PenFamily: "wacom.penfamily.nope",
        },
      ],
    });
    expect(issues(orphan)).toEqual([
      "wacom.session.wap.0001_2024-09-02 PenEntityId: references unknown Pen (wacom.pen.nope)",
      "wacom.session.wap.0001_2024-09-02 TabletEntityId: references unknown Tablet (wacom.tablet.nope)",
      "wacom.session.wap.0001_2024-09-02 PenFamily: references unknown PenFamily (wacom.penfamily.nope)",
    ]);
  });
});

describe("runBrandDriftCheck", () => {
  const drift = /BRANDS \/ BrandEnum/;
  const brandsJson = (ids: readonly string[]) => put("brands/brands.json", { Brands: ids.map((BrandId) => ({ BrandId })) });

  it("is quiet when brands.json and BRANDS agree", () => {
    brandsJson(BRANDS);
    expect(issues(drift)).toEqual([]);
  });

  it("reports a brand on either side only", () => {
    brandsJson([...BRANDS.filter((b) => b !== "VEIKK"), "NEWCO"]);
    expect(issues(drift)).toEqual([
      "NEWCO BrandId: in brands.json but missing from BRANDS / BrandEnum (add to loader-shared.ts BRANDS and schemas.ts BrandEnum)",
      "VEIKK BrandId: in BRANDS / BrandEnum but missing from brands.json (add a Brands entry or remove from loader-shared.ts)",
    ]);
  });
});

describe("last-supported-driver references (#307)", () => {
  const unknownDriver = /references unknown Driver/;
  function withLastDrivers(model: Record<string, string>) {
    put("tablets/WACOM-tablets.json", {
      DrawingTablets: [{ Meta: { EntityId: "wacom.tablet.pth660" }, Model: { Brand: "WACOM", Id: "PTH-660", ...model } }],
    });
    put("drivers/WACOM-drivers.json", {
      Drivers: [
        { EntityId: "wacom.driver.6.3.46.2_windows", Brand: "WACOM", DriverVersion: "6.3.46.2", OSFamily: "WINDOWS" },
        { EntityId: "wacom.driver.6.3.46-2_macos", Brand: "WACOM", DriverVersion: "6.3.46-2", OSFamily: "MACOS" },
      ],
    });
  }

  it("resolves across the build-number separator on the appropriate OS", () => {
    withLastDrivers({ LastSupportedWindowsDriver: "6.3.46-2", LastSupportedMacOSDriver: "6.3.46-2" });
    expect(issues(unknownDriver)).toEqual([]);
  });

  it("reports a version no Driver has", () => {
    withLastDrivers({ LastSupportedWindowsDriver: "6.3.47-1" });
    expect(issues(unknownDriver)).toEqual([
      "wacom.tablet.pth660 Model.LastSupportedWindowsDriver: references unknown Driver (WINDOWS 6.3.47-1)",
    ]);
  });

  it("validates FirstSupportedWindowsDriver and FirstSupportedMacOSDriver against the same OS", () => {
    withLastDrivers({ FirstSupportedWindowsDriver: "6.3.46-2", FirstSupportedMacOSDriver: "6.3.46-2" });
    expect(issues(unknownDriver)).toEqual([]);
    withLastDrivers({ FirstSupportedWindowsDriver: "6.3.99-1" });
    expect(issues(unknownDriver)).toEqual([
      "wacom.tablet.pth660 Model.FirstSupportedWindowsDriver: references unknown Driver (WINDOWS 6.3.99-1)",
    ]);
  });
});

describe("driver support references", () => {
  it("does not resolve a drop build across operating systems", () => {
    put("drivers/WACOM-drivers.json", { Drivers: [
      { EntityId: "wacom.driver.6.4.15-2_macos", Brand: "WACOM", DriverVersion: "6.4.15-2", OSFamily: "MACOS" },
    ] });
    put("tablets/WACOM-tablets.json", { DrawingTablets: [{
      Meta: { EntityId: "wacom.tablet.dth1320" },
      Model: { Brand: "WACOM", Id: "DTH-1320", DriverSupport: { Windows: { FirstExplicitDropDriver: "6.4.15-2" } } },
    }] });
    expect(issues(/references unknown Driver/)).toEqual([
      "wacom.tablet.dth1320 Model.DriverSupport.Windows.FirstExplicitDropDriver: references unknown Driver (WINDOWS 6.4.15-2)",
    ]);
  });
});

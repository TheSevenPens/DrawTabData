// Software records: schema rules, EntityId shape, and BasedOn / Targets
// references (docs/SOFTWARE.md).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { formatDataJson } from "./data-json.js";
import { runDataQuality } from "./data-quality.js";

let dataDir: string;
beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "dq-software-"));
});
afterEach(() => fs.rmSync(dataDir, { recursive: true, force: true }));

const put = (rel: string, value: unknown) => {
  const abs = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, formatDataJson(value));
};

let n = 0;
const sw = (fields: Record<string, unknown>) => ({
  EntityId: "opentabletdriver.software.opentabletdriver",
  Name: "OpenTabletDriver",
  Publisher: "OpenTabletDriver",
  Kind: "DRIVER",
  Origin: "COMMUNITY",
  Platforms: ["WINDOWS"],
  RepoURL: "https://github.com/OpenTabletDriver/OpenTabletDriver",
  ...fields,
  _id: `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`,
  _CreateDate: "2026-12-19T00:00:00.000Z",
  _ModifiedDate: "2026-12-19T00:00:00.000Z",
});

function softwareIssues(records: unknown[]) {
  put("tablets/WACOM-tablets.json", { DrawingTablets: [{ Meta: { EntityId: "wacom.tablet.pth451" }, Model: { Brand: "WACOM", Id: "PTH-451" } }] });
  put("software/software.json", { Software: records });
  return runDataQuality(dataDir)
    .filter((i) => i.file === "software.json")
    .map((i) => `${i.entityId} ${i.field}: ${i.issue}`);
}

const otd = sw({});

describe("Software data quality", () => {
  it("accepts a front-end built on a known project that targets a known tablet", () => {
    expect(softwareIssues([
      otd,
      sw({
        EntityId: "thesevenpens.software.opentabletartist", Name: "OpenTabletArtist", Publisher: "TheSevenPens",
        Kind: "DRIVER_FRONTEND", RepoURL: "https://github.com/TheSevenPens/OpenTabletArtist",
        BasedOn: [{ SoftwareId: otd.EntityId, Relationship: "FRONTEND" }], TargetScope: "ALL_OF_BASE",
        Targets: [{ TabletEntityId: "wacom.tablet.pth451", Label: "Intuos Pro Small", Tested: "TESTED" }],
        FirstReleaseDate: "2026-07",
      }),
    ])).toEqual([]);
  });

  it("flags unknown BasedOn projects, self references and unknown tablets", () => {
    expect(softwareIssues([
      sw({
        BasedOn: [{ SoftwareId: "nobody.software.ghost", Relationship: "FORK" }, { SoftwareId: otd.EntityId, Relationship: "FORK" }],
        Targets: [{ TabletEntityId: "wacom.tablet.nope", Label: "Nope" }],
      }),
    ])).toEqual([
      "opentabletdriver.software.opentabletdriver BasedOn: references unknown Software",
      "opentabletdriver.software.opentabletdriver BasedOn: refers to itself",
      "opentabletdriver.software.opentabletdriver Targets: references unknown Tablet",
    ]);
  });

  it("requires the publisher segment to match the GitHub owner", () => {
    expect(softwareIssues([sw({ EntityId: "someone.software.opentabletdriver" })]))
      .toEqual(["someone.software.opentabletdriver EntityId: publisher segment does not match the GitHub owner"]);
    expect(softwareIssues([sw({ EntityId: "OpenTabletDriver.software.x" })]))
      .toEqual(["OpenTabletDriver.software.x EntityId: is not <publisher>.software.<slug>"]);
  });

  it("keeps app-only fields off drivers and checks target scopes", () => {
    const issues = softwareIssues([
      sw({ Pricing: ["FREE"] }),
      sw({ EntityId: "opentabletdriver.software.a", Kind: "UTILITY", TargetScope: "BROAD", Pricing: ["FREE"] }),
      sw({ EntityId: "opentabletdriver.software.b", TargetScope: "SPECIFIC" }),
      sw({ EntityId: "opentabletdriver.software.c", TargetScope: "ALL_OF_BASE" }),
    ]);
    expect(issues.some((i) => i.includes("Pricing is only for app kinds (DRIVER)"))).toBe(true);
    expect(issues.some((i) => i.includes("opentabletdriver.software.a"))).toBe(false);
    expect(issues.some((i) => i.includes("SPECIFIC needs at least one Targets entry"))).toBe(true);
    expect(issues.some((i) => i.includes("ALL_OF_BASE needs a BasedOn project"))).toBe(true);
  });

  it("rejects a TargetSummary with no Targets behind it", () => {
    expect(softwareIssues([sw({ TargetSummary: "Legacy tablets" })]).some((i) => i.includes("TargetSummary needs the Targets"))).toBe(true);
    expect(softwareIssues([sw({ TargetSummary: "Legacy tablets", Targets: [{ Label: "XD-0405-R" }] })])).toEqual([]);
  });

  it("rejects malformed release dates", () => {
    expect(softwareIssues([sw({ FirstReleaseDate: "May 2026" })]).length).toBeGreaterThan(0);
    expect(softwareIssues([sw({ FirstReleaseDate: "2026" })])).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  isBuiltOnExistingDriver, parseSoftwareEntityId, publisherSlug, softwareBuiltOn, softwareForTablet,
  softwarePlatformsLabel, softwareTargetsLabel, softwareLicenseLabel,
} from "./software-helpers.js";

const OTD = "opentabletdriver.software.opentabletdriver";

describe("software helpers", () => {
  it("slugs publishers the way EntityIds use them", () => {
    expect(publisherSlug("Next-Tablet-Driver")).toBe("nexttabletdriver");
    expect(publisherSlug("The-Hassle")).toBe("thehassle");
    expect(publisherSlug("Erik Simonič")).toBe("eriksimonic");
  });

  it("parses software EntityIds and rejects other entities", () => {
    expect(parseSoftwareEntityId("modfox.software.nib")).toEqual({ publisher: "modfox", slug: "nib" });
    expect(parseSoftwareEntityId("wacom.driver.6.4.8-1_windows")).toBeNull();
    expect(parseSoftwareEntityId("wacom.tablet.pth451")).toBeNull();
  });

  it("treats front-ends, forks, ports and patches as built on a driver, not data reuse", () => {
    expect(isBuiltOnExistingDriver({ BasedOn: [{ SoftwareId: OTD, Relationship: "FRONTEND" }] })).toBe(true);
    expect(isBuiltOnExistingDriver({ BasedOn: [{ SoftwareId: OTD, Relationship: "PORT" }] })).toBe(true);
    expect(isBuiltOnExistingDriver({ BasedOn: [{ SoftwareId: OTD, Relationship: "DATA" }] })).toBe(false);
    expect(isBuiltOnExistingDriver({})).toBe(false);
  });

  it("finds projects built on a project and projects that target a tablet", () => {
    const all = [
      { EntityId: "a.software.a", BasedOn: [{ SoftwareId: OTD, Relationship: "FRONTEND" as const }] },
      { EntityId: "b.software.b", Targets: [{ TabletEntityId: "wacom.tablet.pth451", Label: "PTH-451" }] },
      { EntityId: "c.software.c" },
    ];
    expect(softwareBuiltOn(all, OTD).map((s) => s.EntityId)).toEqual(["a.software.a"]);
    expect(softwareForTablet(all, "wacom.tablet.pth451").map((s) => s.EntityId)).toEqual(["b.software.b"]);
  });

  it("labels platforms, licenses and targets", () => {
    expect(softwarePlatformsLabel({ Platforms: ["MACOS", "WINDOWS"] })).toBe("macOS, Windows");
    expect(softwareLicenseLabel("UNSPECIFIED")).toBe("Not specified");
    expect(softwareLicenseLabel("MIT")).toBe("MIT");
    expect(softwareTargetsLabel({
      TargetScope: "SPECIFIC",
      Targets: [{ Label: "CTL-490", Tested: "TESTED" }, { Label: "CTH-490", Tested: "LISTED" }],
    })).toBe("CTL-490, CTH-490 (untested)");
    expect(softwareTargetsLabel({ TargetScope: "ALL_OF_BASE", BasedOn: [{ SoftwareId: OTD, Relationship: "FRONTEND" }] }))
      .toBe("All OTD-supported tablets");
    expect(softwareTargetsLabel({
      TargetScope: "ALL_OF_BASE",
      BasedOn: [{ SoftwareId: "thesevenpens.software.opentabletartist", Relationship: "FORK" }, { SoftwareId: OTD, Relationship: "FORK" }],
      Targets: [{ Label: "RTM-500" }],
    })).toBe("RTM-500; all OTD-supported tablets");
  });
});

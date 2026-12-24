import { describe, expect, it } from "vitest";
import {
  isBuiltOnExistingDriver, parseSoftwareEntityId, softwareCategoriesLabel, softwarePricingLabel, appPlatformChoices, publisherSlug, softwareBuiltOn, softwareForTablet,
  softwarePlatformsLabel, softwareTargetsLabel, softwareTargetsShortLabel, TARGETS_SHORT_MAX, softwareLicenseLabel,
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
    expect(isBuiltOnExistingDriver({ Kind: "DRIVER", BasedOn: [{ SoftwareId: OTD, Relationship: "FRONTEND" }] })).toBe(true);
    expect(isBuiltOnExistingDriver({ Kind: "DRIVER", BasedOn: [{ SoftwareId: OTD, Relationship: "PORT" }] })).toBe(true);
    expect(isBuiltOnExistingDriver({ Kind: "DRIVER", BasedOn: [{ SoftwareId: OTD, Relationship: "DATA" }] })).toBe(false);
    expect(isBuiltOnExistingDriver({ Kind: "DRIVER" })).toBe(false);
    // An app that is a white-label of another app isn't a driver at all.
    expect(isBuiltOnExistingDriver({ Kind: "APP", BasedOn: [{ SoftwareId: OTD, Relationship: "WHITE_LABEL" }] })).toBe(false);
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

describe("softwareTargetsShortLabel", () => {
  const listed = (...labels: string[]) => labels.map((Label) => ({ Label }));

  it("shows a short list in full", () => {
    const s = { TargetScope: "SPECIFIC" as const, Targets: listed("HS64", "HS611") };
    expect(softwareTargetsShortLabel(s)).toBe("HS64, HS611");
    expect(softwareTargetsShortLabel({})).toBe("");
  });

  it("uses the summary with the tablet count, and leaves the full label alone", () => {
    const s = { TargetSummary: "Legacy Wacom serial tablets", Targets: listed("XD-0405-R", "SD-421E") };
    expect(softwareTargetsShortLabel(s)).toBe("Legacy Wacom serial tablets (2)");
    expect(softwareTargetsLabel(s)).toBe("XD-0405-R, SD-421E");
  });

  it("cuts a long list to the tablets that fit, counting the rest", () => {
    const Targets = listed("Wacom Intuos CTL-490", "Wacom Intuos CTH-490", "Wacom Intuos CTL-690", "Wacom Intuos CTH-690");
    const label = softwareTargetsShortLabel({ Targets });
    expect(label).toBe("Wacom Intuos CTL-490, Wacom Intuos CTH-490 +2 more");
    expect(label.length).toBeLessThanOrEqual(TARGETS_SHORT_MAX);
  });

  it("keeps one tablet when even that is too long, and never cuts a single target", () => {
    const long = "x".repeat(TARGETS_SHORT_MAX + 1);
    expect(softwareTargetsShortLabel({ Targets: listed(long, "b") })).toBe(`${long} +1 more`);
    expect(softwareTargetsShortLabel({ Targets: listed(long) })).toBe(long);
  });

  it("still says a project covers its base driver's tablets", () => {
    expect(softwareTargetsShortLabel({
      TargetScope: "ALL_OF_BASE",
      BasedOn: [{ SoftwareId: OTD, Relationship: "FORK" }],
      Targets: listed("Huion Inspiroy RTM-500", "Huion Inspiroy RTP-700"),
    })).toBe("Huion Inspiroy RTM-500 +1 more; all OTD-supported tablets");
  });
});

describe("app labels", () => {
  it("labels categories with the docs headings and pricing in words", () => {
    expect(softwareCategoriesLabel({ Categories: ["PAINTING_2D", "MODELING_3D"] })).toBe("Creative 2D, 3D");
    expect(softwareCategoriesLabel({})).toBe("");
    expect(softwarePricingLabel(["ONE_TIME"])).toBe("One-time purchase");
    expect(softwarePricingLabel(["ONE_TIME", "SUBSCRIPTION"])).toBe("One-time purchase or Subscription");
    expect(softwarePricingLabel(undefined)).toBe("");
  });
});

describe("appPlatformChoices", () => {
  it("maps platforms to the apps list choices, folding iOS and iPadOS together", () => {
    expect(appPlatformChoices({ Platforms: ["IPADOS"] })).toEqual(["IPAD"]);
    expect(appPlatformChoices({ Platforms: ["IOS", "WINDOWS"] })).toEqual(["WINDOWS", "IPAD"]);
    expect(appPlatformChoices({ Platforms: [] })).toEqual([]);
  });
});

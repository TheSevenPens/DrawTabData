// @vitest-environment node
import { describe, expect, it } from "vitest";
import * as v from "valibot";
import { readFileSync } from "node:fs";
import { TabletSchema, type DriverSupportAssessment } from "./schemas.js";

const sample = v.parse(
  TabletSchema,
  JSON.parse(readFileSync(new URL("../source/tablets/wacom/wacom.tablet.dth1320.json", import.meta.url), "utf8")),
);
const windows = sample.Model.DriverSupport!.Windows!;

function withWindows(assessment: DriverSupportAssessment, last?: string) {
  return {
    ...sample,
    Model: {
      ...sample.Model,
      LastSupportedWindowsDriver: last,
      DriverSupport: { Windows: assessment },
    },
  };
}

describe("tablet driver support", () => {
  it("allows legacy records without assessments and separate Windows/macOS builds", () => {
    expect(v.safeParse(TabletSchema, { ...sample, Model: { ...sample.Model, DriverSupport: undefined } }).success).toBe(true);
    expect(sample.Model.LastSupportedWindowsDriver).toBe("6.4.14-1");
    expect(sample.Model.LastSupportedMacOSDriver).toBe("6.4.14-2");
    expect(sample.Model.DriverSupport?.MacOS?.FirstExplicitDropDriver).toBe("6.4.15-2");
  });

  it("requires a final build for ENDED and forbids it on other assessed statuses", () => {
    expect(v.safeParse(TabletSchema, withWindows(windows, "6.4.14-1")).success).toBe(true);
    expect(v.safeParse(TabletSchema, withWindows(windows)).success).toBe(false);
    const current = { ...windows, Status: "CURRENT", FirstExplicitDropDriver: undefined } as const;
    expect(v.safeParse(TabletSchema, withWindows(current, "6.4.14-1")).success).toBe(false);
  });

  it("permits a lower bound without claiming a last build or drop", () => {
    const lowerBound = {
      Status: "UNVERIFIED",
      CheckedOn: "2026-12-03",
      EvidenceUrls: [],
      LatestVerifiedCompatibleDriver: "6.3.30-6",
    } as const;
    const assessment = { ...lowerBound, EvidenceUrls: [] };
    expect(v.safeParse(TabletSchema, withWindows(assessment)).success).toBe(true);
    expect(v.safeParse(TabletSchema, withWindows({ ...assessment, FirstExplicitDropDriver: "6.3.31-4" })).success).toBe(false);
  });

  it("rejects malformed assessment dates and evidence URLs", () => {
    expect(v.safeParse(TabletSchema, withWindows({ ...windows, CheckedOn: "2026" }, "6.4.14-1")).success).toBe(false);
    expect(v.safeParse(TabletSchema, withWindows({ ...windows, EvidenceUrls: ["citation"] }, "6.4.14-1")).success).toBe(false);
  });
});

// Pure helpers over Software records: labels for the enums, the
// "built on an existing driver" grouping, and the reverse lookups the
// Explorer needs (which projects build on X, which target tablet Y).
// See docs/SOFTWARE.md.

import type { Software } from "../schemas.js";
import { BUILT_ON_RELATIONSHIPS, DRIVER_SOFTWARE_KINDS } from "../schemas.js";

export const SOFTWARE_KIND_LABELS: Record<string, string> = {
  DRIVER: "Driver",
  DRIVER_FRONTEND: "Driver front-end",
  DRIVER_PATCH: "Driver patch",
  APP: "App",
  UTILITY: "Utility",
};

export const SOFTWARE_PLATFORM_LABELS: Record<string, string> = {
  WINDOWS: "Windows",
  MACOS: "macOS",
  LINUX: "Linux",
  ANDROID: "Android",
  IOS: "iOS",
  IPADOS: "iPadOS",
  CHROMEOS: "ChromeOS",
  WEB: "Web",
};

export const SOFTWARE_RELATIONSHIP_LABELS: Record<string, string> = {
  FRONTEND: "Front-end for",
  FORK: "Fork of",
  PORT: "Port of",
  PATCH: "Patch for",
  DATA: "Uses data from",
  REFERENCE: "Uses as reference",
  WHITE_LABEL: "White-label of",
};

export const SOFTWARE_CATEGORY_LABELS: Record<string, string> = {
  PAINTING_2D: "Creative 2D",
  PIXEL_ART: "Sprites and pixel art",
  SKETCHING: "Sketching",
  VECTOR: "Vector",
  MODELING_3D: "3D",
  PHOTO_EDITING: "Photo editing",
  PRESENTING: "Presenting",
  DIAGRAMMING: "Diagramming and whiteboarding",
  NOTE_TAKING: "Note-taking",
  ANIMATION: "Animation",
};

export const SOFTWARE_PRICING_LABELS: Record<string, string> = {
  FREE: "Free",
  ONE_TIME: "One-time purchase",
  SUBSCRIPTION: "Subscription",
  FREEMIUM: "Free with paid features",
};

export function softwareCategoriesLabel(s: Pick<Software, "Categories">): string {
  return (s.Categories ?? []).map((c) => SOFTWARE_CATEGORY_LABELS[c] ?? c).join(", ");
}

/** "One-time purchase or Subscription"; "" when unknown. */
export function softwarePricingLabel(pricing: readonly string[] | undefined): string {
  return (pricing ?? []).map((p) => SOFTWARE_PRICING_LABELS[p] ?? p).join(" or ");
}

/** The one-click platform choices on the Explorer's apps list. iPad and
 * iPhone apps share one choice: most are listed as iOS, some as iPadOS. */
export const APP_PLATFORM_CHOICES: readonly { value: string; label: string; platforms: readonly string[] }[] = [
  { value: "WINDOWS", label: "Windows", platforms: ["WINDOWS"] },
  { value: "MACOS", label: "macOS", platforms: ["MACOS"] },
  { value: "LINUX", label: "Linux", platforms: ["LINUX"] },
  { value: "IPAD", label: "iPad / iPhone", platforms: ["IPADOS", "IOS"] },
  { value: "ANDROID", label: "Android", platforms: ["ANDROID"] },
  { value: "CHROMEOS", label: "ChromeOS", platforms: ["CHROMEOS"] },
  { value: "WEB", label: "Web", platforms: ["WEB"] },
];

/** The platform choices (APP_PLATFORM_CHOICES values) a record runs on. */
export function appPlatformChoices(s: Pick<Software, "Platforms">): string[] {
  return APP_PLATFORM_CHOICES.filter((c) => c.platforms.some((p) => s.Platforms.includes(p as never))).map((c) => c.value);
}

export const SOFTWARE_LICENSE_LABELS: Record<string, string> = {
  CUSTOM: "Custom / non-standard",
  SOURCE_AVAILABLE: "Source-available",
  PROPRIETARY: "Proprietary",
  UNSPECIFIED: "Not specified",
};

export function softwareKindLabel(kind: string): string {
  return SOFTWARE_KIND_LABELS[kind] ?? kind;
}

export function softwarePlatformsLabel(s: Pick<Software, "Platforms">): string {
  return s.Platforms.map((p) => SOFTWARE_PLATFORM_LABELS[p] ?? p).join(", ");
}

export function softwareLicenseLabel(license: string | undefined): string {
  if (!license) return "";
  return SOFTWARE_LICENSE_LABELS[license] ?? license;
}

/** True when the project builds on an existing driver (front-end, fork,
 * port, patch) rather than being a new driver of its own. */
export function isBuiltOnExistingDriver(s: Pick<Software, "BasedOn" | "Kind">): boolean {
  if (!DRIVER_SOFTWARE_KINDS.includes(s.Kind)) return false;
  return (s.BasedOn ?? []).some((b) => BUILT_ON_RELATIONSHIPS.includes(b.Relationship));
}

/** Software records that list `softwareId` in their BasedOn. */
export function softwareBuiltOn<T extends Pick<Software, "BasedOn">>(all: readonly T[], softwareId: string): T[] {
  return all.filter((s) => (s.BasedOn ?? []).some((b) => b.SoftwareId === softwareId));
}

/** Software records that name the tablet in Targets. */
export function softwareForTablet<T extends Pick<Software, "Targets">>(all: readonly T[], tabletEntityId: string): T[] {
  return all.filter((s) => (s.Targets ?? []).some((t) => t.TabletEntityId === tabletEntityId));
}

/** The publisher segment an EntityId should start with: lowercase letters
 * and digits of the Publisher (spaces, dashes and dots dropped). */
export function publisherSlug(publisher: string): string {
  return publisher.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");
}

/** `<publisher>.software.<slug>` parts, or null when the id isn't one. */
export function parseSoftwareEntityId(entityId: string): { publisher: string; slug: string } | null {
  const parts = entityId.split(".");
  if (parts.length !== 3 || parts[1] !== "software" || !parts[0] || !parts[2]) return null;
  return { publisher: parts[0], slug: parts[2] };
}

/** Short names for the drivers other projects build on. */
export const BASE_DRIVER_SHORT_NAMES: Record<string, string> = {
  "opentabletdriver.software.opentabletdriver": "OTD",
  "linuxwacom.software.linuxwacom": "Linux Wacom",
  "digimend.software.digimend": "DIGImend",
};

type TargetsInput = Pick<Software, "TargetScope" | "Targets" | "BasedOn">;

const targetLabels = (s: TargetsInput): string[] =>
  (s.Targets ?? []).map((t) => (t.Tested === "LISTED" ? `${t.Label} (untested)` : t.Label));

/** "All OTD-supported tablets" for ALL_OF_BASE, otherwise "". */
function baseTargetsLabel(s: TargetsInput): string {
  if (s.TargetScope !== "ALL_OF_BASE") return "";
  const bases = (s.BasedOn ?? []).map((b) => b.SoftwareId);
  // A fork of a fork (OpenTabletArtist -> OTD) still names the driver.
  const base = bases.find((id) => id in BASE_DRIVER_SHORT_NAMES) ?? bases[0];
  const short = base ? BASE_DRIVER_SHORT_NAMES[base] ?? base.split(".")[2] : "base driver";
  return `All ${short}-supported tablets`;
}

/** "<listed>; all OTD-supported tablets", or whichever half exists. */
function joinTargets(listed: string, all: string): string {
  if (!listed || !all) return listed || all;
  return `${listed}; ${all.charAt(0).toLowerCase()}${all.slice(1)}`;
}

/** Targets as one string, every tablet named: "Intuos Pro Small (PTH-451)",
 * untested ones marked. The full value that filters, search and exports use. */
export function softwareTargetsLabel(s: TargetsInput): string {
  return joinTargets(targetLabels(s).join(", "), baseTargetsLabel(s));
}

/** Longest target text a table cell shows before it is shortened. */
export const TARGETS_SHORT_MAX = 60;

/** Targets for a table cell. The record's TargetSummary with the number of
 * tablets behind it, when there is one; otherwise the full label, cut to the
 * first tablets "+N more" when it runs past TARGETS_SHORT_MAX characters. */
export function softwareTargetsShortLabel(s: TargetsInput & Pick<Software, "TargetSummary">): string {
  const labels = targetLabels(s);
  const all = baseTargetsLabel(s);
  if (s.TargetSummary) return joinTargets(`${s.TargetSummary} (${labels.length})`, all);

  const full = softwareTargetsLabel(s);
  if (full.length <= TARGETS_SHORT_MAX || labels.length < 2) return full;
  // Always at least one tablet, even if it alone is over the limit.
  for (let shown = labels.length - 1; shown > 1; shown--) {
    const short = joinTargets(`${labels.slice(0, shown).join(", ")} +${labels.length - shown} more`, all);
    if (short.length <= TARGETS_SHORT_MAX) return short;
  }
  return joinTargets(`${labels[0]} +${labels.length - 1} more`, all);
}

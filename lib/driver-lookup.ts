// Resolve a tablet's last-supported-driver strings to Driver entities
// (DrawTabDataExplorer #307).
//
// Model.LastSupportedWindowsDriver / LastSupportedMacOSDriver stay the
// verbatim strings from Wacom's end-of-support page ("6.3.46-2"); they are
// matched to a Driver on read, never migrated. Matching is exact first, then
// separator-insensitive on the build number: the EOSL page writes
// "6.3.46-2" where newer Driver records store "6.3.46.2" — same build.

export type DriverPlatform = "WINDOWS" | "MACOS";

export const FIRST_SUPPORTED_DRIVER_FIELDS = [
  { field: "FirstSupportedWindowsDriver", platform: "WINDOWS" },
  { field: "FirstSupportedMacOSDriver", platform: "MACOS" },
] as const satisfies readonly { field: string; platform: DriverPlatform }[];

export const LAST_SUPPORTED_DRIVER_FIELDS = [
  { field: "LastSupportedWindowsDriver", platform: "WINDOWS" },
  { field: "LastSupportedMacOSDriver", platform: "MACOS" },
] as const satisfies readonly { field: string; platform: DriverPlatform }[];

export const SUPPORTED_DRIVER_FIELDS = [
  ...FIRST_SUPPORTED_DRIVER_FIELDS,
  ...LAST_SUPPORTED_DRIVER_FIELDS,
] as const satisfies readonly { field: string; platform: DriverPlatform }[];

/**
 * Compatibility export for older consumers. All previously exempt builds now
 * have Driver records; new support assessments should resolve to a real build.
 */
export const UNRECORDED_DRIVERS: ReadonlySet<string> = new Set();

/** "6.3.46.2" and "6.3.46-2" -> the same key: the separator before the last segment is normalised. */
export function driverVersionKey(version: string): string {
  return version.trim().toLowerCase().replace(/[.-](?=[^.-]+$)/, "-");
}

interface DriverLike {
  EntityId: string;
  Brand: string;
  DriverVersion: string;
  OSFamily: string;
}

export interface DriverIndex {
  exact: Map<string, string>;
  normalized: Map<string, string>;
}

const indexKey = (brand: string, platform: string, version: string) => `${brand}|${platform}|${version}`;

export function buildDriverIndex(drivers: readonly DriverLike[]): DriverIndex {
  const exact = new Map<string, string>();
  const normalized = new Map<string, string>();
  for (const d of drivers) {
    exact.set(indexKey(d.Brand, d.OSFamily, d.DriverVersion.trim()), d.EntityId);
    const nk = indexKey(d.Brand, d.OSFamily, driverVersionKey(d.DriverVersion));
    if (!normalized.has(nk)) normalized.set(nk, d.EntityId);
  }
  return { exact, normalized };
}

/** The Driver EntityId a tablet's version string names, or undefined. */
export function resolveDriver(
  index: DriverIndex,
  brand: string,
  platform: DriverPlatform,
  version: string,
): string | undefined {
  return (
    index.exact.get(indexKey(brand, platform, version.trim())) ??
    index.normalized.get(indexKey(brand, platform, driverVersionKey(version)))
  );
}

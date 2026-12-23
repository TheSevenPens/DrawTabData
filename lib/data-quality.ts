import * as fs from "fs";
import * as path from "path";
import * as v from "valibot";
import { listManagedDataFiles, readDataJson } from "./data-json.js";
import { duplicateUuids, type UuidRecord } from "./record-uuid.js";
import {
  TabletSchema,
  PenSchema,
  PenFamilySchema,
  TabletFamilySchema,
  DriverSchema,
  BrandSchema,
  PenCompatGroupedSchema,
  PressureResponseSchema,
  PressureRangeSchema,
  RatingSchema,
  RecommendationNoteSchema,
  RecommendationListSchema,
  PriceSchema,
  InventoryPenSchema,
  InventoryTabletSchema,
  SoftwareSchema,
  PressureTiersFileSchema,
} from "./schemas.js";
import { publisherSlug } from "./software/software-helpers.js";
import { BRANDS } from "./loader-shared.js";
import { deriveSessionEntityId, sessionEntityId } from "./pressure/session-id.js";
import { findEncodingDamage, describeEncodingDamage } from "./encoding-damage.js";
import { releaseOrigin } from "./entities/age-format.js";
import { buildDriverIndex, driverVersionKey, resolveDriver, SUPPORTED_DRIVER_FIELDS, UNRECORDED_DRIVERS } from "./driver-lookup.js";

// --- Types ---

export interface Issue {
  file: string;
  entityId: string;
  field: string;
  issue: string;
  value?: string;
}

interface RawRecord {
  [key: string]: unknown;
}

// --- Helpers ---

function getString(r: RawRecord, field: string): string | undefined {
  const v = r[field];
  return typeof v === "string" ? v : undefined;
}

function getNestedString(r: RawRecord, ...path: string[]): string | undefined {
  let cur: unknown = r;
  for (const key of path) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as RawRecord)[key];
  }
  return typeof cur === "string" ? cur : undefined;
}

function getEntityId(r: RawRecord): string {
  // Try nested tablet structure first, then flat (pens, drivers, etc.)
  return getNestedString(r, "Meta", "EntityId")
    ?? getString(r, "EntityId")
    ?? getString(r, "ModelId")
    ?? getString(r, "PenId")
    ?? "UNKNOWN";
}

// --- Schema-based shape validation ---

function checkSchema(
  schema: v.GenericSchema | v.GenericSchemaAsync,
  record: RawRecord,
  file: string,
): Issue[] {
  const result = v.safeParse(schema as v.GenericSchema, record);
  if (result.success) return [];
  const eid = getEntityId(record);
  return result.issues.map((iss) => {
    const pathParts = (iss.path ?? []).map((p: { key?: unknown }) => String(p.key ?? ""));
    const field = pathParts.join(".") || "(root)";
    const value = iss.received !== undefined && iss.received !== "undefined"
      ? String(iss.received)
      : undefined;
    return {
      file,
      entityId: eid,
      field,
      issue: iss.message,
      value,
    };
  });
}

// --- Business-rule checks (not expressible in the schema) ---

function checkTabletEntityId(t: RawRecord, file: string): Issue[] {
  const issues: Issue[] = [];
  const eid = getEntityId(t);
  const brand = getNestedString(t, "Model", "Brand");
  const id = getNestedString(t, "Model", "Id");
  const idSuffix = getNestedString(t, "Model", "IdSuffix");
  const entityId = getNestedString(t, "Meta", "EntityId");
  if (brand && id) {
    const normalize = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
    let expected = `${brand.toLowerCase()}.tablet.${normalize(id)}`;
    if (idSuffix) expected += `_${normalize(idSuffix)}`;
    if (entityId !== expected) {
      issues.push({
        file,
        entityId: eid,
        field: "Meta.EntityId",
        issue: "does not match derived value",
        value: `got "${entityId}", expected "${expected}"`,
      });
    }
  }
  return issues;
}

// ReleaseYear is the canonical year; ReleaseDate refines it. When the two
// disagree about the year, one of them is wrong, and the UI shows both — the
// Model tab prints ReleaseYear as "Year" while Age is measured from
// ReleaseDate, so a drifted record contradicts itself on screen. The gap is
// usually a stale ReleaseYear, but on the reused-Model.Id records (Wacom
// shipped CT-0405-U in 1997, 2004 and 2005) it's the ReleaseDate that looks
// inherited from the earlier generation. Either way a human has to pick.
function checkTabletReleaseYearDrift(t: RawRecord, file: string): Issue[] {
  const releaseYear = getNestedString(t, "Model", "ReleaseYear");
  const releaseDate = getNestedString(t, "Model", "ReleaseDate");
  if (!releaseYear || !releaseDate) return [];
  const yearFromDate = releaseDate.slice(0, 4);
  if (!/^\d{4}$/.test(yearFromDate) || yearFromDate === releaseYear) return [];
  return [
    {
      file,
      entityId: getEntityId(t),
      field: "Model.ReleaseYear",
      issue: "disagrees with the year in Model.ReleaseDate",
      value: `ReleaseYear "${releaseYear}" vs ReleaseDate "${releaseDate}"`,
    },
  ];
}

// Each MANUFACTURER* link type backs a single derived accessor
// (tabletManufacturer{ProductLink,UserManual}), so a tablet must carry at most
// one of each. More than one means the derived value is ambiguous.
function checkTabletManufacturerLinks(t: RawRecord, file: string): Issue[] {
  const issues: Issue[] = [];
  const eid = getEntityId(t);
  const model = (t as Record<string, unknown>).Model as Record<string, unknown> | undefined;
  const links = (model?.Links as { Type?: string }[] | undefined) ?? [];
  for (const type of ["MANUFACTURERPRODUCTINFO", "MANUFACTURERUSERMANUAL"] as const) {
    const n = links.filter((l) => l.Type === type).length;
    if (n > 1) {
      issues.push({
        file,
        entityId: eid,
        field: "Model.Links",
        issue: `more than one ${type} entry`,
        value: `found ${n}`,
      });
    }
  }
  return issues;
}

function checkPenEntityId(p: RawRecord, file: string): Issue[] {
  return checkDerivedEntityId(p, file, "PEN", "PenId");
}

function checkSessionEntityId(s: RawRecord, file: string): Issue[] {
  const brand = getString(s, "Brand");
  const invId = getString(s, "InventoryId");
  const date = getString(s, "Date");
  const entityId = getString(s, "EntityId");
  if (!brand || !invId || !date) return [];
  const expected = deriveSessionEntityId({
    Brand: brand,
    InventoryId: invId,
    Date: date,
    IdSuffix: getString(s, "IdSuffix"),
  });
  if (entityId === expected) return [];
  return [
    {
      file,
      entityId: entityId ?? expected,
      field: "EntityId",
      issue: "does not match derived value",
      value: `got "${entityId}", expected "${expected}"`,
    },
  ];
}

function checkDriverEntityId(d: RawRecord, file: string): Issue[] {
  const issues: Issue[] = [];
  const eid = getEntityId(d);
  const brand = getString(d, "Brand");
  const version = getString(d, "DriverVersion");
  const os = getString(d, "OSFamily");
  const entityId = getString(d, "EntityId");
  if (brand && version && os) {
    const expected =
      brand.toLowerCase() + ".driver." + version.toLowerCase() + "_" + os.toLowerCase();
    if (entityId !== expected) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: "does not match derived value",
        value: `got "${entityId}", expected "${expected}"`,
      });
    }
  }
  return issues;
}

/** Structural check for family-type EntityIds: must be lowercase,
 * shaped as `<brand>.<typeSegment>.<id>`, with the brand portion
 * matching the Brand field. The `<id>` portion is user-chosen so we
 * can't derive it, only validate shape.
 */
function checkFamilyEntityId(typeSegment: "penfamily" | "tabletfamily") {
  return (r: RawRecord, file: string): Issue[] => {
    const issues: Issue[] = [];
    const eid = getEntityId(r);
    const brand = getString(r, "Brand");
    const entityId = getString(r, "EntityId");
    if (!brand || !entityId) return issues;

    if (entityId !== entityId.toLowerCase()) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: "must be all lowercase",
        value: entityId,
      });
    }
    const parts = entityId.toLowerCase().split(".");
    if (parts.length !== 3) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: `expected 3 dot-segments (brand.${typeSegment}.id)`,
        value: entityId,
      });
      return issues;
    }
    if (parts[0] !== brand.toLowerCase()) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: `brand segment "${parts[0]}" does not match Brand "${brand}"`,
        value: entityId,
      });
    }
    if (parts[1] !== typeSegment) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: `type segment must be "${typeSegment}", got "${parts[1]}"`,
        value: entityId,
      });
    }
    if (!parts[2]) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: "id segment is empty",
        value: entityId,
      });
    }
    return issues;
  };
}

function checkDerivedEntityId(
  r: RawRecord,
  file: string,
  entityType: string,
  idField: string,
): Issue[] {
  const issues: Issue[] = [];
  const eid = getEntityId(r);
  const brand = getString(r, "Brand");
  const id = getString(r, idField);
  const entityId = getString(r, "EntityId");
  if (brand && id) {
    const expected =
      brand.toLowerCase() +
      "." +
      entityType.toLowerCase() +
      "." +
      id.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
    if (entityId !== expected) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: "does not match derived value",
        value: `got "${entityId}", expected "${expected}"`,
      });
    }
  }
  return issues;
}

function checkDuplicateEntityIds(
  records: { file: string; record: RawRecord }[],
): Issue[] {
  const issues: Issue[] = [];
  const seen = new Map<string, string>();
  for (const { file, record } of records) {
    const eid = getNestedString(record, "Meta", "EntityId") ?? getString(record, "EntityId");
    if (!eid) continue;
    const prev = seen.get(eid);
    if (prev) {
      issues.push({
        file,
        entityId: eid,
        field: "EntityId",
        issue: `duplicate EntityId (also in ${prev})`,
      });
    } else {
      seen.set(eid, file);
    }
  }
  return issues;
}

// --- Generic per-entity runner ---

interface EntityCheckSpec {
  dirName: string;
  fileSuffix: string;
  rootKey: string;
  schema: v.GenericSchema;
  /** Per-record business rule checks (e.g. derived EntityId). */
  perRecordChecks?: ((record: RawRecord, file: string) => Issue[])[];
  /** Whether to check for duplicate EntityIds across files. */
  dedupe?: boolean;
}

function runEntityChecks(dataDir: string, spec: EntityCheckSpec): Issue[] {
  const dir = path.join(dataDir, spec.dirName);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(spec.fileSuffix));

  const issues: Issue[] = [];
  const allRecords: { file: string; record: RawRecord }[] = [];

  for (const file of files) {
    const filePath = path.join(dir, file);
    const raw = fs.readFileSync(filePath, "utf-8");
    const data = JSON.parse(raw) as Record<string, unknown>;
    const items = data[spec.rootKey];
    if (!Array.isArray(items)) continue;

    for (const record of items as RawRecord[]) {
      allRecords.push({ file, record });
      issues.push(...checkSchema(spec.schema, record, file));
      for (const check of spec.perRecordChecks ?? []) {
        issues.push(...check(record, file));
      }
    }
  }

  if (spec.dedupe) {
    issues.push(...checkDuplicateEntityIds(allRecords));
  }

  return issues;
}

// --- Software (single file, data/software/software.json) ---
//
// EntityId is `<publisher>.software.<slug>`, all lowercase letters, digits,
// `_` and `-` in the slug. For a GitHub project the publisher segment is the
// repo owner (lowercased, punctuation dropped), so two projects with the
// same name ("nib") stay apart. BasedOn and Targets must resolve.

const SOFTWARE_ID = /^[a-z0-9]+\.software\.[a-z0-9][a-z0-9_-]*$/;

function checkSoftwareRecord(r: RawRecord, file: string): Issue[] {
  const issues: Issue[] = [];
  const entityId = getString(r, "EntityId") ?? "";
  if (!SOFTWARE_ID.test(entityId)) {
    issues.push({ file, entityId, field: "EntityId", issue: "is not <publisher>.software.<slug>", value: entityId });
    return issues;
  }
  const repo = getString(r, "RepoURL");
  const owner = repo ? githubOwner(repo) : null;
  if (owner !== null) {
    const expected = publisherSlug(owner);
    if (entityId.split(".")[0] !== expected) {
      issues.push({
        file, entityId, field: "EntityId", issue: "publisher segment does not match the GitHub owner",
        value: `got "${entityId.split(".")[0]}", expected "${expected}"`,
      });
    }
  }
  for (const field of ["RepoURL", "HomepageURL"]) {
    const url = getString(r, field);
    if (url && !/^https:\/\/\S+$/.test(url)) {
      issues.push({ file, entityId, field, issue: "is not an https URL", value: url });
    }
  }
  return issues;
}

/** The owner of a github.com repository URL, or null for any other URL. */
export function githubOwner(url: string): string | null {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.hostname !== "github.com") return null;
  const owner = parsed.pathname.split("/").filter(Boolean)[0];
  return owner ?? null;
}

function runSoftwareCrossChecks(dataDir: string, tabletEntityIds: ReadonlySet<string>): Issue[] {
  const issues: Issue[] = [];
  const records = readAllInDir(dataDir, "software", "Software");
  const ids = new Set(records.map(({ record }) => getString(record, "EntityId") ?? ""));
  for (const { file, record } of records) {
    const entityId = getString(record, "EntityId") ?? "UNKNOWN";
    for (const b of (record.BasedOn as { SoftwareId?: string }[] | undefined) ?? []) {
      if (b.SoftwareId === entityId) {
        issues.push({ file, entityId, field: "BasedOn", issue: "refers to itself", value: b.SoftwareId });
      } else if (b.SoftwareId && !ids.has(b.SoftwareId)) {
        issues.push({ file, entityId, field: "BasedOn", issue: "references unknown Software", value: b.SoftwareId });
      }
    }
    for (const t of (record.Targets as { TabletEntityId?: string }[] | undefined) ?? []) {
      if (t.TabletEntityId && !tabletEntityIds.has(t.TabletEntityId)) {
        issues.push({ file, entityId, field: "Targets", issue: "references unknown Tablet", value: t.TabletEntityId });
      }
    }
  }
  return issues;
}

// --- Brands (single-file, no brand partitioning) ---

function runBrandsChecks(dataDir: string): Issue[] {
  const filePath = path.join(dataDir, "brands", "brands.json");
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf-8");
  const data = JSON.parse(raw) as { Brands?: RawRecord[] };
  const issues: Issue[] = [];
  const records: { file: string; record: RawRecord }[] = [];
  for (const record of data.Brands ?? []) {
    records.push({ file: "brands.json", record });
    issues.push(...checkSchema(BrandSchema, record, "brands.json"));
  }
  issues.push(...checkDuplicateEntityIds(records));
  return issues;
}

// --- Pressure tiers (data/reference/pressure-tiers.json) ---

function runPressureTierChecks(dataDir: string): Issue[] {
  const filePath = path.join(dataDir, "reference", "pressure-tiers.json");
  if (!fs.existsSync(filePath)) return [];
  const result = v.safeParse(PressureTiersFileSchema, readDataJson(filePath));
  if (result.success) return [];
  return result.issues.map((i) => ({
    file: "pressure-tiers.json",
    entityId: "",
    field: v.getDotPath(i) ?? "",
    issue: i.message,
  }));
}

// --- Brand drift: brands.json must agree with the BRANDS / BrandEnum list ---
//
// brands.json is the source of truth for the human-facing brand catalog,
// but BRANDS in loader-shared.ts (and the BrandEnum picklist in schemas.ts)
// is what code actually validates against. Drift between the two means a
// brand exists in one place but not the other — silently breaking either
// data loading or schema validation.

function runBrandDriftCheck(dataDir: string): Issue[] {
  const filePath = path.join(dataDir, "brands", "brands.json");
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf-8");
  const data = JSON.parse(raw) as { Brands?: { BrandId?: string }[] };
  const idsInData = new Set(
    (data.Brands ?? []).map((b) => b.BrandId).filter((s): s is string => !!s),
  );
  const idsInEnum = new Set<string>(BRANDS);
  const issues: Issue[] = [];
  for (const id of idsInData) {
    if (!idsInEnum.has(id)) {
      issues.push({
        file: "brands.json",
        entityId: id,
        field: "BrandId",
        issue: "in brands.json but missing from BRANDS / BrandEnum",
        value: "add to loader-shared.ts BRANDS and schemas.ts BrandEnum",
      });
    }
  }
  for (const id of idsInEnum) {
    if (!idsInData.has(id)) {
      issues.push({
        file: "brands.json",
        entityId: id,
        field: "BrandId",
        issue: "in BRANDS / BrandEnum but missing from brands.json",
        value: "add a Brands entry or remove from loader-shared.ts",
      });
    }
  }
  return issues;
}

// --- Cross-entity orphan reference checks ---
//
// These need data from multiple files at once (a Tablet's Model.Family
// pointing to a TabletFamily that exists, etc.). The browser data-quality
// page also runs these checks; mirroring them in the CLI means a typo
// fails validation instead of silently producing an iPad that doesn't
// link to its family page.

function readAllInDir(
  dataDir: string,
  dirName: string,
  rootKey: string,
): { file: string; record: RawRecord }[] {
  const dir = path.join(dataDir, dirName);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  const all: { file: string; record: RawRecord }[] = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(dir, file), "utf-8");
    const data = JSON.parse(raw) as Record<string, unknown>;
    const items = data[rootKey];
    if (Array.isArray(items)) {
      for (const record of items as RawRecord[]) {
        all.push({ file, record });
      }
    }
  }
  return all;
}

function runCrossEntityChecks(dataDir: string): Issue[] {
  const tablets = readAllInDir(dataDir, "tablets", "DrawingTablets");
  const pens = readAllInDir(dataDir, "pens", "Pens");
  const tabletFamilies = readAllInDir(dataDir, "tablet-families", "TabletFamilies");
  const penFamilies = readAllInDir(dataDir, "pen-families", "PenFamilies");
  const penCompat = readAllInDir(dataDir, "pen-compat", "PenCompat");

  const tabletModelIds = new Set<string>();
  for (const { record } of tablets) {
    const id = getNestedString(record, "Model", "Id");
    if (id) tabletModelIds.add(id);
  }
  const penKeys = new Set<string>();
  for (const { record } of pens) {
    const id = getString(record, "PenId");
    const brand = getString(record, "Brand");
    if (id && brand) penKeys.add(`${brand}|${id}`);
  }
  const tabletFamilyIds = new Set<string>();
  for (const { record } of tabletFamilies) {
    const id = getString(record, "EntityId");
    if (id) tabletFamilyIds.add(id);
  }
  const penFamilyIds = new Set<string>();
  for (const { record } of penFamilies) {
    const id = getString(record, "EntityId");
    if (id) penFamilyIds.add(id);
  }

  const issues: Issue[] = [];

  // Tablet.Model.Family -> TabletFamily.EntityId
  for (const { file, record } of tablets) {
    const family = getNestedString(record, "Model", "Family");
    if (family && !tabletFamilyIds.has(family)) {
      issues.push({
        file,
        entityId: getEntityId(record),
        field: "Model.Family",
        issue: "references unknown TabletFamily",
        value: family,
      });
    }
  }

  // Pen.PenFamily -> PenFamily.EntityId
  for (const { file, record } of pens) {
    const family = getString(record, "PenFamily");
    if (family && !penFamilyIds.has(family)) {
      issues.push({
        file,
        entityId: getEntityId(record),
        field: "PenFamily",
        issue: "references unknown PenFamily",
        value: family,
      });
    }
  }

  // Tablet.Model.IncludedPen -> Pen.EntityId, and a tablet can't ship a pen
  // introduced after it (#312). The Medium V2 had ReleaseYear 2020 with two
  // 2023 pens and nothing noticed: its own year fields agreed with each
  // other, so only a check across records could see it. Direction matters —
  // a tablet newer than its pens is normal. Pens without a year are skipped.
  const penYearById = new Map<string, number | undefined>();
  for (const { record } of pens) {
    const id = getString(record, "EntityId");
    const year = parseInt(getString(record, "ReleaseYear") ?? "", 10);
    if (id) penYearById.set(id, isNaN(year) ? undefined : year);
  }
  for (const { file, record } of tablets) {
    const included = (record.Model as { IncludedPen?: unknown } | undefined)?.IncludedPen;
    if (!Array.isArray(included)) continue;
    const origin = releaseOrigin(
      getNestedString(record, "Model", "ReleaseDate"),
      getNestedString(record, "Model", "ReleaseYear"),
    );
    const tabletYear = origin ? parseInt(origin.slice(0, 4), 10) : undefined;
    for (const penId of included) {
      if (typeof penId !== "string") continue;
      if (!penYearById.has(penId)) {
        issues.push({
          file,
          entityId: getEntityId(record),
          field: "Model.IncludedPen",
          issue: "references unknown Pen",
          value: penId,
        });
        continue;
      }
      const penYear = penYearById.get(penId);
      if (tabletYear !== undefined && penYear !== undefined && tabletYear < penYear) {
        issues.push({
          file,
          entityId: getEntityId(record),
          field: "Model.IncludedPen",
          issue: "ships a pen introduced later than the tablet",
          value: `tablet ${tabletYear} vs ${penId} ${penYear}`,
        });
      }
    }
  }

  // A pen a tablet ships with works with that tablet, so pen-compat must say
  // so. Sixteen tablets shipped a pen their pen-compat row didn't list, and
  // the pen pages showed those tablets as incompatible (DrawTabData #54).
  const compatKeys = new Set<string>();
  for (const { record } of penCompat) {
    const brand = getString(record, "Brand");
    const penId = getString(record, "PenId");
    const tabletIds = (record as { TabletIds?: unknown }).TabletIds;
    if (!brand || !penId || !Array.isArray(tabletIds)) continue;
    for (const tid of tabletIds) compatKeys.add(`${brand}|${penId}|${tid}`);
  }
  const penById = new Map<string, { brand?: string; penId?: string }>();
  for (const { record } of pens) {
    const id = getString(record, "EntityId");
    if (id) penById.set(id, { brand: getString(record, "Brand"), penId: getString(record, "PenId") });
  }
  for (const { file, record } of tablets) {
    const included = (record.Model as { IncludedPen?: unknown } | undefined)?.IncludedPen;
    const tabletId = getNestedString(record, "Model", "Id");
    if (!Array.isArray(included) || !tabletId) continue;
    for (const penEntityId of included) {
      const pen = typeof penEntityId === "string" ? penById.get(penEntityId) : undefined;
      if (!pen?.brand || !pen.penId) continue; // unknown pens are reported above
      if (!compatKeys.has(`${pen.brand}|${pen.penId}|${tabletId}`)) {
        issues.push({
          file,
          entityId: getEntityId(record),
          field: "PenCompat",
          issue: "ships a pen its pen-compat row doesn't list",
          value: `${penEntityId} (add ${tabletId} to ${pen.brand} ${pen.penId})`,
        });
      }
    }
  }

  // Pressure response references
  const pressureResponse = readAllInDir(
    dataDir,
    "pressure-response",
    "PressureResponse",
  );
  const penEntityIds = new Set<string>();
  for (const { record } of pens) {
    const id = getString(record, "EntityId");
    if (id) penEntityIds.add(id);
  }
  const tabletEntityIds = new Set<string>();
  for (const { record } of tablets) {
    const id = getNestedString(record, "Meta", "EntityId");
    if (id) tabletEntityIds.add(id);
  }
  for (const { file, record } of pressureResponse) {
    const brand = getString(record, "Brand");
    const invId = getString(record, "InventoryId");
    const date = getString(record, "Date");
    const eid =
      brand && invId && date
        ? sessionEntityId({ EntityId: getString(record, "EntityId"), Brand: brand, InventoryId: invId, Date: date })
        : getEntityId(record);
    const penRef = getString(record, "PenEntityId");
    if (penRef && !penEntityIds.has(penRef)) {
      issues.push({
        file,
        entityId: eid,
        field: "PenEntityId",
        issue: "references unknown Pen",
        value: penRef,
      });
    }
    const tabletRef = getString(record, "TabletEntityId");
    if (tabletRef && !tabletEntityIds.has(tabletRef)) {
      issues.push({
        file,
        entityId: eid,
        field: "TabletEntityId",
        issue: "references unknown Tablet",
        value: tabletRef,
      });
    }
    const penFamilyRef = getString(record, "PenFamily");
    if (penFamilyRef && !penFamilyIds.has(penFamilyRef)) {
      issues.push({
        file,
        entityId: eid,
        field: "PenFamily",
        issue: "references unknown PenFamily",
        value: penFamilyRef,
      });
    }
  }

  // Inventory -> the models it records units of (DrawTabData #44). Six tablet
  // units pointed at EntityIds no tablet has (a typo, a PTK- for a PTH-, three
  // models never added), and five ModelIds held a name or a differently
  // punctuated id — anything joining on either silently lost those units.
  // TabletType restates the tablet's Model.Type, so it must agree: HUT.0019,
  // a Kamvas Pro 24 pen display, was recorded as a PENTABLET for six months.
  const tabletModelByEntityId = new Map<string, { id?: string; type?: string }>();
  for (const { record } of tablets) {
    const id = getNestedString(record, "Meta", "EntityId");
    if (id) {
      tabletModelByEntityId.set(id, {
        id: getNestedString(record, "Model", "Id"),
        type: getNestedString(record, "Model", "Type"),
      });
    }
  }
  const inventoryTablets = readAllInDir(dataDir, "inventory", "InventoryTablets");
  const tabletUnitIds = new Set<string>();
  for (const { file, record } of inventoryTablets) {
    const unit = getString(record, "InventoryId") ?? "UNKNOWN";
    tabletUnitIds.add(unit);
    const ref = getString(record, "TabletEntityId");
    if (!ref) continue;
    const model = tabletModelByEntityId.get(ref);
    if (!model) {
      issues.push({ file, entityId: unit, field: "TabletEntityId", issue: "references unknown Tablet", value: ref });
      continue;
    }
    const modelId = getString(record, "ModelId");
    if (modelId !== undefined && modelId !== model.id) {
      issues.push({
        file,
        entityId: unit,
        field: "ModelId",
        issue: "is not the tablet's Model.Id",
        value: `got "${modelId}", ${ref} has "${model.id}"`,
      });
    }
    const tabletType = getString(record, "TabletType");
    if (tabletType !== undefined && tabletType !== model.type) {
      issues.push({
        file,
        entityId: unit,
        field: "TabletType",
        issue: "is not the tablet's Model.Type",
        value: `got "${tabletType}", ${ref} has "${model.type}"`,
      });
    }
  }
  for (const { file, record } of readAllInDir(dataDir, "inventory", "InventoryPens")) {
    const unit = getString(record, "InventoryId") ?? "UNKNOWN";
    const ref = getString(record, "PenEntityId");
    if (ref && !penEntityIds.has(ref)) {
      issues.push({ file, entityId: unit, field: "PenEntityId", issue: "references unknown Pen", value: ref });
    }
    const withTablet = getString(record, "WithTabletInventoryId");
    if (withTablet && !tabletUnitIds.has(withTablet)) {
      issues.push({
        file,
        entityId: unit,
        field: "WithTabletInventoryId",
        issue: "references unknown tablet inventory unit",
        value: withTablet,
      });
    }
  }

  issues.push(...runSoftwareCrossChecks(dataDir, new Set(tabletModelByEntityId.keys())));

  // Recommendations and prices -> the tablet or pen they are about. Brand
  // restates the EntityId's first segment, so it must agree.
  const deviceIds = new Set<string>([...tabletModelByEntityId.keys(), ...penEntityIds]);
  for (const [dir, rootKey] of [
    ["recommendations", "Ratings"],
    ["recommendations", "Notes"],
    ["recommendations", "Lists"],
    ["prices", "Prices"],
  ] as const) {
    for (const { file, record } of readAllInDir(dataDir, dir, rootKey)) {
      const ref = getString(record, "EntityId");
      const id = getString(record, "_id") ?? "UNKNOWN";
      if (ref && !deviceIds.has(ref)) {
        issues.push({ file, entityId: id, field: "EntityId", issue: "references unknown Tablet or Pen", value: ref });
      }
      const brand = getString(record, "Brand");
      if (ref && brand && ref.split(".")[0].toUpperCase() !== brand) {
        issues.push({ file, entityId: ref, field: "Brand", issue: "does not match the EntityId's brand", value: brand });
      }
    }
  }

  // Last-supported-driver strings must name a Driver (#307): resolved on
  // read, exactly or across the build-number separator, never stored as an
  // id. UNRECORDED_DRIVERS lists the macOS builds knowingly left unlinked.
  const driverIndex = buildDriverIndex(
    readAllInDir(dataDir, "drivers", "Drivers").map(({ record }) => ({
      EntityId: getString(record, "EntityId") ?? "",
      Brand: getString(record, "Brand") ?? "",
      DriverVersion: getString(record, "DriverVersion") ?? "",
      OSFamily: getString(record, "OSFamily") ?? "",
    })),
  );
  for (const { file, record } of tablets) {
    const brand = getNestedString(record, "Model", "Brand") ?? "";
    for (const { field, platform } of SUPPORTED_DRIVER_FIELDS) {
      const version = getNestedString(record, "Model", field);
      if (!version || UNRECORDED_DRIVERS.has(`${platform}|${version}`)) continue;
      if (!resolveDriver(driverIndex, brand, platform, version)) {
        issues.push({
          file,
          entityId: getEntityId(record),
          field: `Model.${field}`,
          issue: "references unknown Driver",
          value: `${platform} ${version}`,
        });
      }
    }
    for (const [os, platform, lastField] of [
      ["Windows", "WINDOWS", "LastSupportedWindowsDriver"],
      ["MacOS", "MACOS", "LastSupportedMacOSDriver"],
    ] as const) {
      const last = getNestedString(record, "Model", lastField);
      for (const field of ["FirstExplicitDropDriver", "LatestVerifiedCompatibleDriver"] as const) {
        const version = getNestedString(record, "Model", "DriverSupport", os, field);
        if (!version) continue;
        const issue = !resolveDriver(driverIndex, brand, platform, version)
          ? "references unknown Driver"
          : field === "FirstExplicitDropDriver" && last && driverVersionKey(last) === driverVersionKey(version)
            ? "drop driver is the same as the last-supported driver"
            : undefined;
        if (issue) issues.push({
          file,
          entityId: getEntityId(record),
          field: `Model.DriverSupport.${os}.${field}`,
          issue,
          value: `${platform} ${version}`,
        });
      }
    }
  }

  // PenCompat.PenId / TabletIds -> Pen.PenId / Tablet.Model.Id
  for (const { file, record } of penCompat) {
    const penId = getString(record, "PenId");
    const brand = getString(record, "Brand");
    if (penId && brand && !penKeys.has(`${brand}|${penId}`)) {
      issues.push({
        file,
        entityId: penId,
        field: "PenId",
        issue: "pen-compat references unknown pen",
        value: penId,
      });
    }
    const tabletIdsRaw = record.TabletIds;
    if (Array.isArray(tabletIdsRaw)) {
      for (const tid of tabletIdsRaw) {
        if (typeof tid === "string" && !tabletModelIds.has(tid)) {
          issues.push({
            file,
            entityId: penId ?? "UNKNOWN",
            field: "TabletIds",
            issue: "pen-compat references unknown tablet",
            value: tid,
          });
        }
      }
    }
  }

  return issues;
}

// --- Inventory: duplicate InventoryId check ---
//
// Every physical unit should have a unique InventoryId within its collection
// (InventoryPens, InventoryTablets). Duplicates make per-unit lookups
// ambiguous — pressure measurements/sessions keyed on InventoryId can attach
// to the wrong model. "UNASSIGNED" is exempt (it's a placeholder, repeatable).

function runInventoryDuplicateCheck(dataDir: string): Issue[] {
  const dir = path.join(dataDir, "inventory");
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  const issues: Issue[] = [];
  // Namespace by root key so pen ids and tablet ids are checked independently.
  const seen = new Map<string, Map<string, string>>();
  for (const file of files) {
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) as Record<
      string,
      unknown
    >;
    for (const [rootKey, items] of Object.entries(data)) {
      if (!Array.isArray(items)) continue;
      let ns = seen.get(rootKey);
      if (!ns) {
        ns = new Map<string, string>();
        seen.set(rootKey, ns);
      }
      for (const record of items as RawRecord[]) {
        const invId = getString(record, "InventoryId");
        if (!invId || invId === "UNASSIGNED") continue;
        const prev = ns.get(invId);
        if (prev) {
          issues.push({
            file,
            entityId: invId,
            field: "InventoryId",
            issue: `duplicate InventoryId (also in ${prev})`,
            value: getString(record, "PenEntityId") ?? getString(record, "TabletEntityId"),
          });
        } else {
          ns.set(invId, file);
        }
      }
    }
  }
  return issues;
}

// --- Encoding damage ---
//
// Text that survived a broken encoding round-trip: cp1252 mojibake, or a
// U+FFFD where bytes were lost. Both arrive by the same route — extraction
// from vendor pages — and neither shows up in any other check: the damage
// passes the schema, breaks no join, and renders as something that merely
// looks slightly odd. XPT.0007's ModelName carried "GEN2Â 165Hz" for five
// months before anyone noticed. See GitHub #322.
//
// This walks every JSON file under data/, not just the entity directories,
// because the one real instance lived in data/inventory/. Detection is in
// encoding-damage.ts; what stays quiet matters as much as what fires.

function listJsonFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJsonFilesRecursive(full));
    else if (entry.name.endsWith(".json")) out.push(full);
  }
  return out;
}

/** Nearest identifier for a record, for a report that names the row. */
function nearestId(node: RawRecord): string | undefined {
  return getNestedString(node, "Meta", "EntityId")
    ?? getString(node, "EntityId")
    ?? getString(node, "InventoryId")
    ?? getString(node, "PenId")
    ?? getString(node, "ModelId");
}

function runEncodingChecks(dataDir: string): Issue[] {
  if (!fs.existsSync(dataDir)) return [];
  const issues: Issue[] = [];

  for (const full of listJsonFilesRecursive(dataDir)) {
    const file = path.relative(dataDir, full).split(path.sep).join("/");
    const parsed: unknown = JSON.parse(fs.readFileSync(full, "utf-8"));

    const walk = (node: unknown, trail: string[], id: string): void => {
      if (typeof node === "string") {
        for (const damage of findEncodingDamage(node)) {
          issues.push({
            file,
            entityId: id,
            field: trail.join("."),
            issue: describeEncodingDamage(damage),
            value: damage.excerpt,
          });
        }
      } else if (Array.isArray(node)) {
        node.forEach((child, i) => walk(child, [...trail, `[${i}]`], id));
      } else if (node !== null && typeof node === "object") {
        const record = node as RawRecord;
        const here = nearestId(record) ?? id;
        for (const [key, child] of Object.entries(record)) {
          walk(child, [...trail, key], here);
        }
      }
    };

    walk(parsed, [], "UNKNOWN");
  }

  return issues;
}

// --- Runner ---

export function runUuidChecks(dataDir: string): Issue[] {
  const records: UuidRecord[] = [];
  for (const file of listManagedDataFiles(dataDir)) {
    const envelope = readDataJson<Record<string, unknown>>(file);
    for (const value of Object.values(envelope)) {
      if (!Array.isArray(value)) continue;
      for (const record of value) if (record && typeof record === "object" && !Array.isArray(record)) {
        records.push({ file: path.relative(dataDir, file).replace(/\\/g, "/"),
          entityId: getString(record, "InventoryId") ?? getEntityId(record), record });
      }
    }
  }
  return duplicateUuids(records).map(({ current, prior, uuid }) => ({
    file: current.file,
    entityId: current.entityId ?? "UNKNOWN",
    field: current.record.Meta ? "Meta._id" : "_id",
    issue: `duplicate UUID (also in ${prior.file}, ${prior.entityId})`, value: uuid,
  }));
}

export function runDataQuality(dataDir: string): Issue[] {
  return [
    ...runUuidChecks(dataDir),
    ...runEntityChecks(dataDir, { dirName: "pressure-range", fileSuffix: "-pressure-range.json", rootKey: "PressureRange", schema: PressureRangeSchema }),
    ...runEntityChecks(dataDir, { dirName: "recommendations", fileSuffix: "-ratings.json", rootKey: "Ratings", schema: RatingSchema }),
    ...runEntityChecks(dataDir, { dirName: "recommendations", fileSuffix: "-notes.json", rootKey: "Notes", schema: RecommendationNoteSchema }),
    ...runEntityChecks(dataDir, { dirName: "recommendations", fileSuffix: "-lists.json", rootKey: "Lists", schema: RecommendationListSchema }),
    ...runEntityChecks(dataDir, { dirName: "prices", fileSuffix: "-prices.json", rootKey: "Prices", schema: PriceSchema }),
    ...runEntityChecks(dataDir, { dirName: "inventory", fileSuffix: "-pens.json", rootKey: "InventoryPens", schema: InventoryPenSchema }),
    ...runEntityChecks(dataDir, { dirName: "inventory", fileSuffix: "-tablets.json", rootKey: "InventoryTablets", schema: InventoryTabletSchema }),
    ...runEntityChecks(dataDir, {
      dirName: "tablets",
      fileSuffix: "-tablets.json",
      rootKey: "DrawingTablets",
      schema: TabletSchema,
      perRecordChecks: [
        checkTabletEntityId,
        checkTabletManufacturerLinks,
        checkTabletReleaseYearDrift,
      ],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "pens",
      fileSuffix: "-pens.json",
      rootKey: "Pens",
      schema: PenSchema,
      perRecordChecks: [checkPenEntityId],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "pen-families",
      fileSuffix: "-pen-families.json",
      rootKey: "PenFamilies",
      schema: PenFamilySchema,
      perRecordChecks: [checkFamilyEntityId("penfamily")],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "tablet-families",
      fileSuffix: "-tablet-families.json",
      rootKey: "TabletFamilies",
      schema: TabletFamilySchema,
      perRecordChecks: [checkFamilyEntityId("tabletfamily")],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "drivers",
      fileSuffix: "-drivers.json",
      rootKey: "Drivers",
      schema: DriverSchema,
      perRecordChecks: [checkDriverEntityId],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "pen-compat",
      fileSuffix: "-pen-compat.json",
      rootKey: "PenCompat",
      schema: PenCompatGroupedSchema,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "pressure-response",
      fileSuffix: "-pressure-response.json",
      rootKey: "PressureResponse",
      schema: PressureResponseSchema,
      perRecordChecks: [checkSessionEntityId],
      dedupe: true,
    }),
    ...runEntityChecks(dataDir, {
      dirName: "software",
      fileSuffix: "software.json",
      rootKey: "Software",
      schema: SoftwareSchema,
      perRecordChecks: [checkSoftwareRecord],
      dedupe: true,
    }),
    ...runBrandsChecks(dataDir),
    ...runBrandDriftCheck(dataDir),
    ...runPressureTierChecks(dataDir),
    ...runCrossEntityChecks(dataDir),
    ...runInventoryDuplicateCheck(dataDir),
    ...runEncodingChecks(dataDir),
  ];
}

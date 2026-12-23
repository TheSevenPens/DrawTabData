// High-level data-access API. Wraps the URL and disk loaders behind a
// uniform interface, lazy-loads each entity collection on first access,
// caches the result for subsequent calls, and exposes a fluent query
// builder backed by the existing pipeline engine.
//
// Records returned by the dataset carry relationship helper methods
// (e.g. `tablet.getCompatiblePens()`) bound to the parent dataset via
// closure. The same helpers are also available as `ds.method(record)`
// — both APIs are kept; the record-method form delegates to the
// dataset-method form internally.
//
// Example:
//
//   const ds = new DrawTabDataSet({ kind: "url", baseUrl: "" });
//   const wacomTablets = await ds.Tablets
//     .filter("Brand", "==", "WACOM")
//     .sort("ModelReleaseYear", "desc")
//     .take(20)
//     .toArray();
//
//   const pens = await wacomTablets[0].getCompatiblePens();

import type { Tablet, Pen, PenFamily, TabletFamily, Driver, PenCompat, PressureResponse, PressureRange, Brand, VersionInfo, ISOPaperSize, USPaperSize, PressureTierScale, WacomUpdateProduct, OTDConfigFile, OTDAuditStatus, MacHollywoodDataset, MacHollywoodAnnotations } from "./drawtab-loader.js";
import {
  ShardedURLLoader,
  loadVersionFromURL,
  loadISOPaperSizesFromURL,
  loadUSPaperSizesFromURL,
  loadPressureTiersFromURL,
  loadWacomUpdateProductsFromURL,
  loadOtdConfigFromURL,
  loadOtdEntityAuditFromURL,
  loadMacHollywoodFromURL,
  loadMacHollywoodAnnotationsFromURL,
  loadDocLinksFromURL,
  type DocLink,
} from "./drawtab-loader.js";
import { BRANDS, RECOMMENDERS, expandPenCompat, type PenCompatGrouped } from "./loader-shared.js";
import type { AnyFieldDef, Loader } from "@thesevenpens/queriton";
import { Query, DataSet } from "@thesevenpens/queriton";
import { BRAND_FIELDS } from "./entities/brand-fields.js";
import { TABLET_FIELDS } from "./entities/tablet-fields.js";
import { TABLET_FAMILY_FIELDS } from "./entities/tablet-family-fields.js";
import { PEN_FIELDS } from "./entities/pen-fields.js";
import { PEN_FAMILY_FIELDS } from "./entities/pen-family-fields.js";
import { DRIVER_FIELDS } from "./entities/driver-fields.js";
import { PEN_COMPAT_FIELDS } from "./entities/pen-compat-fields.js";
import { PRESSURE_RESPONSE_FIELDS } from "./entities/pressure-response-fields.js";
import { PRESSURE_RANGE_FIELDS } from "./entities/pressure-range-fields.js";
import { RATING_FIELDS, RECOMMENDATION_NOTE_FIELDS, RECOMMENDATION_LIST_FIELDS } from "./entities/recommendation-fields.js";
import { PRICE_FIELDS } from "./entities/price-fields.js";
import { SOFTWARE_FIELDS } from "./entities/software-fields.js";
import type { Rating, RecommendationNote, RecommendationList, Price, Software } from "./schemas.js";
import { softwareBuiltOn, softwareForTablet } from "./software/software-helpers.js";
import { INVENTORY_PEN_FIELDS, type InventoryPen } from "./entities/inventory-pen-fields.js";
import { INVENTORY_TABLET_FIELDS, inventoryModelValues, type InventoryTablet } from "./entities/inventory-tablet-fields.js";
import { sessionEntityId } from "./pressure/session-id.js";
import { buildInventoryDefects } from "./pressure/defects.js";
import { attachComputed } from "./computed.js";
import { currentPrice, currentRating } from "./recommendations.js";

/** Count rows per key, skipping rows with no key. */
function countBy<T>(rows: readonly T[], key: (row: T) => string | undefined): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const k = key(r);
    if (k) out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

// --- Source ----------------------------------------------------------------

export type DataSource =
  | { kind: "url"; baseUrl: string; userId?: string }
  | { kind: "disk"; dataDir: string; userId?: string };

// --- Record types with relationship methods --------------------------------
//
// Each entity returned by the dataset is a shallow clone of the raw loaded
// record with extra non-enumerable methods bound to the parent dataset.

export type TabletWithRels = Tablet & {
  getCompatiblePens(): Promise<PenWithRels[]>;
  getFamily(): Promise<TabletFamilyWithRels | null>;
  getBrand(): Promise<BrandWithRels | null>;
};

export type PenWithRels = Pen & {
  getCompatibleTablets(): Promise<TabletWithRels[]>;
  getFamily(): Promise<PenFamilyWithRels | null>;
  getBrand(): Promise<BrandWithRels | null>;
};

export type TabletFamilyWithRels = TabletFamily & {
  getTablets(): Promise<TabletWithRels[]>;
  getBrand(): Promise<BrandWithRels | null>;
};

export type PenFamilyWithRels = PenFamily & {
  getPens(): Promise<PenWithRels[]>;
  getBrand(): Promise<BrandWithRels | null>;
};

export type BrandWithRels = Brand & {
  getTablets(): Promise<TabletWithRels[]>;
  getPens(): Promise<PenWithRels[]>;
};

export type DriverWithRels = Driver & {
  getBrand(): Promise<BrandWithRels | null>;
};

export type InventoryPenWithRels = InventoryPen & {
  getPen(): Promise<PenWithRels | null>;
};

export type InventoryTabletWithRels = InventoryTablet & {
  getTablet(): Promise<TabletWithRels | null>;
};

export type PressureResponseWithRels = PressureResponse & {
  getPen(): Promise<PenWithRels | null>;
  getTablet(): Promise<TabletWithRels | null>;
  getPenFamily(): Promise<PenFamilyWithRels | null>;
};

export type PressureRangeWithRels = PressureRange & {
  getPen(): Promise<PenWithRels | null>;
  getTablet(): Promise<TabletWithRels | null>;
};

// --- Loader factory --------------------------------------------------------
//
// Constructs a `Loader<T>` over the brand-sharded JSON convention, picking
// the URL or disk implementation based on `DataSource.kind`. Used by the
// `DrawTabDataSet` constructor below; the URL/disk split is the only place
// this file needs to branch on source.kind.

export interface LoaderOpts<T, Raw = T> {
  shards: readonly string[];
  filePath: (shard: string) => string;
  rootKey: string;
  transform?: (raw: Raw[]) => T[];
}

/**
 * Builds the disk branch's loader. Injected rather than imported: a static
 * import of drawtab-loader-node.js pulls node:fs into this module, and this
 * module is reachable from every browser bundle that touches the dataset —
 * so the disk loader was shipping to browsers as dead code. Node callers get
 * it wired for them by createDiskDataSet() in dataset-node.ts.
 */
export type DiskLoaderFactory = <T, Raw = T>(
  dataDir: string,
  opts: LoaderOpts<T, Raw>,
) => Loader<T>;

export interface DataSetOptions {
  diskLoaderFactory?: DiskLoaderFactory;
}

type Manifest = () => Promise<ReadonlySet<string> | null>;

function makeShardedLoader<T, Raw = T>(
  source: DataSource,
  diskLoaderFactory: DiskLoaderFactory | undefined,
  opts: LoaderOpts<T, Raw>,
  manifest?: Manifest,
): Loader<T> {
  if (source.kind === "url") {
    return new ShardedURLLoader<T, Raw>(source.baseUrl, { ...opts, manifest });
  }
  if (!diskLoaderFactory) {
    throw new Error(
      'Disk-mode DrawTabDataSet needs a disk loader. Build it with createDiskDataSet() ' +
        'from dataset-node.js rather than `new DrawTabDataSet({ kind: "disk", ... })` — ' +
        "the disk loader is kept out of this module so browser bundles don't pull in node:fs.",
    );
  }
  return diskLoaderFactory<T, Raw>(source.dataDir, opts);
}

function requireUserId(source: DataSource): string {
  if (!source.userId) {
    throw new Error(
      "Inventory access requires a userId in the DataSource (e.g. { kind: 'url', baseUrl: '', userId: 'sevenpens' }).",
    );
  }
  return source.userId;
}

// --- Augmentation helpers --------------------------------------------------
//
// Each `wrap*` returns a shallow clone of the raw record with relationship
// methods attached as non-enumerable properties — keeps JSON.stringify and
// Object.keys behaving as on the raw record while adding ergonomics.

function defineHidden<T extends object>(
  obj: T,
  methods: Record<string, (...args: unknown[]) => unknown>,
): T {
  for (const [name, fn] of Object.entries(methods)) {
    Object.defineProperty(obj, name, {
      value: fn,
      enumerable: false,
      writable: false,
      configurable: false,
    });
  }
  return obj;
}

// --- Dataset ---------------------------------------------------------------

/**
 * High-level entry point. Construct once, then access entity collections
 * via the typed properties (`ds.Tablets`, `ds.Pens`, etc.). Each collection
 * is loaded lazily on first access and cached for the lifetime of the
 * instance by the generic `DataSet` base class.
 */
export class DrawTabDataSet extends DataSet {
  private readonly source: DataSource;
  // Single-file resources, memoised per DataSet. A failed load is dropped
  // from the cache so the next call retries (see cachedFile).
  private readonly fileCache = new Map<string, Promise<unknown>>();

  constructor(source: DataSource, options: DataSetOptions = {}) {
    super();
    this.source = source;

    // Every sharded loader shares the build-time file manifest (URL mode).
    const manifest: Manifest = () => this.fileManifest();
    const loaderFor = <T, Raw = T>(opts: LoaderOpts<T, Raw>) =>
      makeShardedLoader<T, Raw>(source, options.diskLoaderFactory, opts, manifest);

    const brandsLoader = loaderFor<Brand>({
      shards: ["brands"],
      filePath: (s) => `brands/${s}.json`,
      rootKey: "Brands",
    });
    const tabletsLoader = loaderFor<Tablet>({
      shards: BRANDS,
      filePath: (s) => `tablets/${s}-tablets.json`,
      rootKey: "DrawingTablets",
    });
    const tabletFamiliesLoader = loaderFor<TabletFamily>({
      shards: BRANDS,
      filePath: (s) => `tablet-families/${s}-tablet-families.json`,
      rootKey: "TabletFamilies",
    });
    const pensLoader = loaderFor<Pen>({
      shards: BRANDS,
      filePath: (s) => `pens/${s}-pens.json`,
      rootKey: "Pens",
    });
    const penFamiliesLoader = loaderFor<PenFamily>({
      shards: BRANDS,
      filePath: (s) => `pen-families/${s}-pen-families.json`,
      rootKey: "PenFamilies",
    });
    const driversLoader = loaderFor<Driver>({
      shards: BRANDS,
      filePath: (s) => `drivers/${s}-drivers.json`,
      rootKey: "Drivers",
    });
    const penCompatLoader = loaderFor<PenCompat, PenCompatGrouped>({
      shards: BRANDS,
      filePath: (s) => `pen-compat/${s}-pen-compat.json`,
      rootKey: "PenCompat",
      transform: expandPenCompat,
    });
    const pressureResponseLoader = loaderFor<PressureResponse>({
      shards: BRANDS,
      filePath: (s) => `pressure-response/${s}-pressure-response.json`,
      rootKey: "PressureResponse",
    });
    const pressureRangeLoader = loaderFor<PressureRange>({
      shards: BRANDS,
      filePath: (s) => `pressure-range/${s}-pressure-range.json`,
      rootKey: "PressureRange",
    });

    const recLoader = <T,>(kind: string, rootKey: string) =>
      loaderFor<T>({ shards: RECOMMENDERS, filePath: (s) => `recommendations/${s}-${kind}.json`, rootKey });
    const ratingsLoader = recLoader<Rating>("ratings", "Ratings");
    const notesLoader = recLoader<RecommendationNote>("notes", "Notes");
    const listsLoader = recLoader<RecommendationList>("lists", "Lists");
    // Community drivers, driver front-ends and apps: one file, no brand
    // sharding (publishers aren't tablet brands). See docs/SOFTWARE.md.
    const softwareLoader = loaderFor<Software>({
      shards: ["software"],
      filePath: (s) => `software/${s}.json`,
      rootKey: "Software",
    });
    const pricesLoader = loaderFor<Price>({
      shards: BRANDS,
      filePath: (s) => `prices/${s}-prices.json`,
      rootKey: "Prices",
    });

    const rawRatings = () => this.cachedFile("raw:Ratings", () => ratingsLoader.load());
    const rawPrices = () => this.cachedFile("raw:Prices", () => pricesLoader.load());
    /** Current rating and current USD price per EntityId (Tablets and Pens). */
    const recsByEntity = async () => {
      const [ratings, prices] = await Promise.all([rawRatings(), rawPrices()]);
      const group = <T extends { EntityId: string }>(rows: T[]) => {
        const m = new Map<string, T[]>();
        for (const r of rows) (m.get(r.EntityId) ?? m.set(r.EntityId, []).get(r.EntityId)!).push(r);
        return m;
      };
      const out = new Map<string, { Rating?: string; PriceUSD?: string; PriceUSDDate?: string }>();
      for (const [id, rs] of group(ratings)) out.set(id, { Rating: currentRating(rs)?.rating });
      for (const [id, ps] of group(prices)) {
        const p = currentPrice(ps);
        if (p) out.set(id, { ...out.get(id), PriceUSD: p.Amount, PriceUSDDate: p.Date });
      }
      return out;
    };

    // Raw files that more than one collection needs are memoised here (with
    // the same evict-on-failure cache as the single-file resources), so
    // e.g. Pens and PenFamilies share one fetch of the pen files.
    const inventoryLoader = <T,>(kind: "pens" | "tablets", rootKey: string) =>
      loaderFor<T>({
        shards: [requireUserId(source)],
        filePath: (s) => `inventory/${s}-${kind}.json`,
        rootKey,
      });
    const rawTablets = () => this.cachedFile("raw:Tablets", () => tabletsLoader.load());
    const rawPens = () => this.cachedFile("raw:Pens", () => pensLoader.load());
    const rawPenFamilies = () => this.cachedFile("raw:PenFamilies", () => penFamiliesLoader.load());
    const rawPressureResponse = () =>
      this.cachedFile("raw:PressureResponse", () => pressureResponseLoader.load());
    const rawInventoryPens = () =>
      this.cachedFile("raw:InventoryPens", () =>
        inventoryLoader<InventoryPen>("pens", "InventoryPens").load(),
      );
    const rawInventoryTablets = () =>
      this.cachedFile("raw:InventoryTablets", () =>
        inventoryLoader<InventoryTablet>("tablets", "InventoryTablets").load(),
      );
    // Computed fields degrade to 0 without a userId rather than failing the
    // whole collection — a DataSet without one is still valid (#346).
    const optionalInventoryPens = () => (source.userId ? rawInventoryPens() : Promise.resolve([]));
    const optionalInventoryTablets = () =>
      source.userId ? rawInventoryTablets() : Promise.resolve([]);

    // Collections whose FieldDefs show values derived from other collections
    // load exactly the inputs they need and attach the results to each row
    // (see computed.ts). Nothing has to be preloaded by the app, and a
    // consumer can't forget a setup step and read 0.
    this.registerCollection<BrandWithRels>(
      "Brands",
      async () => (await brandsLoader.load()).map((b) => this.wrapBrand(b)),
      BRAND_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<TabletWithRels>(
      "Tablets",
      async () => {
        const [tablets, units, recs] = await Promise.all([rawTablets(), optionalInventoryTablets(), recsByEntity()]);
        const unitsByTablet = countBy(units, (u) => u.TabletEntityId);
        return tablets.map((t) =>
          attachComputed(this.wrapTablet(t), {
            UnitsInInventory: unitsByTablet.get(t.Meta.EntityId) ?? 0,
            ...recs.get(t.Meta.EntityId),
          }),
        );
      },
      TABLET_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<TabletFamilyWithRels>(
      "TabletFamilies",
      async () => (await tabletFamiliesLoader.load()).map((f) => this.wrapTabletFamily(f)),
      TABLET_FAMILY_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<PenWithRels>(
      "Pens",
      async () => {
        const [pens, units, sessionsByPen, families, recs] = await Promise.all([
          rawPens(),
          optionalInventoryPens(),
          this.pressureSessionsByPen(rawPressureResponse),
          rawPenFamilies(),
          recsByEntity(),
        ]);
        const unitsByPen = countBy(units, (u) => u.PenEntityId);
        const familyNames = new Map(families.map((f) => [f.EntityId, f.FamilyName]));
        return pens.map((p) =>
          attachComputed(this.wrapPen(p), {
            UnitsInInventory: unitsByPen.get(p.EntityId) ?? 0,
            PressureSessionCount: sessionsByPen.get(p.EntityId) ?? 0,
            FamilyName: p.PenFamily ? familyNames.get(p.PenFamily) : undefined,
            ...recs.get(p.EntityId),
          }),
        );
      },
      PEN_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<PenFamilyWithRels>(
      "PenFamilies",
      async () => {
        const [families, pens, units] = await Promise.all([
          rawPenFamilies(),
          rawPens(),
          optionalInventoryPens(),
        ]);
        const familyOfPen = new Map<string, string>();
        const modelIds = new Map<string, string[]>();
        for (const p of pens) {
          if (!p.PenFamily) continue;
          familyOfPen.set(p.EntityId, p.PenFamily);
          const list = modelIds.get(p.PenFamily) ?? [];
          list.push(p.PenId);
          modelIds.set(p.PenFamily, list);
        }
        const unitsByFamily = countBy(units, (u) => familyOfPen.get(u.PenEntityId));
        return families.map((f) => {
          const ids = modelIds.get(f.EntityId) ?? [];
          return attachComputed(this.wrapPenFamily(f), {
            PenCount: ids.length,
            InventoryCount: unitsByFamily.get(f.EntityId) ?? 0,
            ModelIds: [...ids].sort((a, b) => a.localeCompare(b)).join(", "),
          });
        });
      },
      PEN_FAMILY_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<DriverWithRels>(
      "Drivers",
      async () => (await driversLoader.load()).map((d) => this.wrapDriver(d)),
      DRIVER_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<PenCompat>(
      "PenCompat",
      () => penCompatLoader.load(),
      PEN_COMPAT_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<PressureResponseWithRels>(
      "PressureResponse",
      async () => {
        const [sessions, units] = await Promise.all([rawPressureResponse(), optionalInventoryPens()]);
        const defects = buildInventoryDefects(units);
        return sessions.map((s) =>
          attachComputed(this.wrapPressureResponse(s), { IsDefective: defects.has(s.InventoryId) }),
        );
      },
      PRESSURE_RESPONSE_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<PressureRangeWithRels>(
      "PressureRange",
      async () => (await pressureRangeLoader.load()).map((m) => this.wrapPressureRange(m)),
      PRESSURE_RANGE_FIELDS as AnyFieldDef[],
    );

    // Recommendations (dated ratings, notes, lists) and dated price
    // observations. See docs/RECOMMENDATIONS.md and docs/PRICES.md.
    this.registerCollection<Rating>("Ratings", () => rawRatings(), RATING_FIELDS as AnyFieldDef[]);
    this.registerCollection<RecommendationNote>("RecommendationNotes", () => notesLoader.load(), RECOMMENDATION_NOTE_FIELDS as AnyFieldDef[]);
    this.registerCollection<RecommendationList>("RecommendationLists", () => listsLoader.load(), RECOMMENDATION_LIST_FIELDS as AnyFieldDef[]);
    this.registerCollection<Price>("Prices", () => rawPrices(), PRICE_FIELDS as AnyFieldDef[]);
    this.registerCollection<Software>("Software", () => softwareLoader.load(), SOFTWARE_FIELDS as AnyFieldDef[]);

    // Inventory: user-sharded, not brand-sharded. The userId is required
    // at *load* time, not at construction — a DataSet without a userId
    // is still usable for non-inventory collections.
    this.registerCollection<InventoryPenWithRels>(
      "InventoryPens",
      async () => (await rawInventoryPens()).map((p) => this.wrapInventoryPen(p)),
      INVENTORY_PEN_FIELDS as AnyFieldDef[],
    );
    this.registerCollection<InventoryTabletWithRels>(
      "InventoryTablets",
      async () => {
        const [units, tablets] = await Promise.all([rawInventoryTablets(), rawTablets()]);
        const modelValues = new Map(tablets.map((t) => [t.Meta.EntityId, inventoryModelValues(t)]));
        return units.map((u) =>
          attachComputed(this.wrapInventoryTablet(u), modelValues.get(u.TabletEntityId) ?? {}),
        );
      },
      INVENTORY_TABLET_FIELDS as AnyFieldDef[],
    );
  }

  // --- Augmentation -- bound to `this` so methods can call back ------------

  private wrapTablet(t: Tablet): TabletWithRels {
    const ds = this;
    return defineHidden({ ...t }, {
      getCompatiblePens: () => ds.getCompatiblePens(t),
      getFamily: () => ds.getTabletFamily(t),
      getBrand: () => ds.getBrand(t),
    }) as TabletWithRels;
  }

  private wrapPen(p: Pen): PenWithRels {
    const ds = this;
    return defineHidden({ ...p }, {
      getCompatibleTablets: () => ds.getCompatibleTablets(p),
      getFamily: () => ds.getPenFamily(p),
      getBrand: () => ds.getBrand(p),
    }) as PenWithRels;
  }

  private wrapTabletFamily(f: TabletFamily): TabletFamilyWithRels {
    const ds = this;
    return defineHidden({ ...f }, {
      getTablets: () => ds.getTabletsInFamily(f),
      getBrand: () => ds.getBrand(f),
    }) as TabletFamilyWithRels;
  }

  private wrapPenFamily(f: PenFamily): PenFamilyWithRels {
    const ds = this;
    return defineHidden({ ...f }, {
      getPens: () => ds.getPensInFamily(f),
      getBrand: () => ds.getBrand(f),
    }) as PenFamilyWithRels;
  }

  private wrapBrand(b: Brand): BrandWithRels {
    const ds = this;
    return defineHidden({ ...b }, {
      getTablets: () => ds.getTabletsForBrand(b),
      getPens: () => ds.getPensForBrand(b),
    }) as BrandWithRels;
  }

  private wrapDriver(d: Driver): DriverWithRels {
    const ds = this;
    return defineHidden({ ...d }, {
      getBrand: () => ds.getBrand(d),
    }) as DriverWithRels;
  }

  private wrapInventoryPen(p: InventoryPen): InventoryPenWithRels {
    const ds = this;
    return defineHidden({ ...p }, {
      getPen: () => ds.getPenForInventory(p),
    }) as InventoryPenWithRels;
  }

  private wrapInventoryTablet(t: InventoryTablet): InventoryTabletWithRels {
    const ds = this;
    return defineHidden({ ...t }, {
      getTablet: () => ds.getTabletForInventory(t),
    }) as InventoryTabletWithRels;
  }

  private wrapPressureResponse(s: PressureResponse): PressureResponseWithRels {
    const ds = this;
    return defineHidden({ ...s }, {
      getPen: () => ds.getPenForSession(s),
      getTablet: () => ds.getTabletForSession(s),
      getPenFamily: () => ds.getPenFamilyForSession(s),
    }) as PressureResponseWithRels;
  }

  private wrapPressureRange(m: PressureRange): PressureRangeWithRels {
    const ds = this;
    return defineHidden({ ...m }, {
      getPen: () => ds.getPenForRange(m),
      getTablet: () => ds.getTabletForRange(m),
    }) as PressureRangeWithRels;
  }

  // --- Collection accessors -- thin delegates over the generic DataSet ----

  get Brands(): Query<BrandWithRels> { return this.get<BrandWithRels>("Brands"); }
  get Tablets(): Query<TabletWithRels> { return this.get<TabletWithRels>("Tablets"); }
  get TabletFamilies(): Query<TabletFamilyWithRels> { return this.get<TabletFamilyWithRels>("TabletFamilies"); }
  get Pens(): Query<PenWithRels> { return this.get<PenWithRels>("Pens"); }
  get PenFamilies(): Query<PenFamilyWithRels> { return this.get<PenFamilyWithRels>("PenFamilies"); }
  get Drivers(): Query<DriverWithRels> { return this.get<DriverWithRels>("Drivers"); }
  get PenCompat(): Query<PenCompat> { return this.get<PenCompat>("PenCompat"); }
  get PressureResponse(): Query<PressureResponseWithRels> { return this.get<PressureResponseWithRels>("PressureResponse"); }
  get PressureRange(): Query<PressureRangeWithRels> { return this.get<PressureRangeWithRels>("PressureRange"); }
  get Ratings(): Query<Rating> { return this.get<Rating>("Ratings"); }
  get RecommendationNotes(): Query<RecommendationNote> { return this.get<RecommendationNote>("RecommendationNotes"); }
  get RecommendationLists(): Query<RecommendationList> { return this.get<RecommendationList>("RecommendationLists"); }
  get Prices(): Query<Price> { return this.get<Price>("Prices"); }
  /** Community drivers, driver front-ends and apps (products, not driver
   * releases — those are Drivers). */
  get Software(): Query<Software> { return this.get<Software>("Software"); }
  /** Per-user inventory. Requires `userId` on the DataSource — accessing
   * the query throws on materialisation if none was supplied. */
  get InventoryPens(): Query<InventoryPenWithRels> { return this.get<InventoryPenWithRels>("InventoryPens"); }
  /** Per-user inventory. Requires `userId` on the DataSource — accessing
   * the query throws on materialisation if none was supplied. */
  get InventoryTablets(): Query<InventoryTabletWithRels> { return this.get<InventoryTabletWithRels>("InventoryTablets"); }

  // --- Dataset-level resolution methods ------------------------------------
  //
  // These are the underlying mechanism the record-method form delegates to.
  // They accept the raw record type but return wrapped records (the dataset
  // caches wrapped records, so the filter results are already augmented).

  /** Software that names this tablet in its Targets. */
  async getSoftwareForTablet(tabletEntityId: string): Promise<Software[]> {
    return softwareForTablet(await this.Software.toArray(), tabletEntityId);
  }

  /** Software whose BasedOn lists this software (front-ends, forks, ...). */
  async getSoftwareBuiltOn(softwareId: string): Promise<Software[]> {
    return softwareBuiltOn(await this.Software.toArray(), softwareId);
  }

  async getCompatiblePens(tablet: Tablet): Promise<PenWithRels[]> {
    // Brand on PenCompat is the pen's brand, not the tablet's. Model IDs
    // such as P01 and P06 are reused by XPPen and UGEE.
    const [pens, compat] = await Promise.all([
      this.Pens.toArray(),
      this.PenCompat.filter("TabletId", "==", tablet.Model.Id).toArray(),
    ]);
    const keys = new Set(compat.map((c) => `${c.Brand}|${c.PenId}`));
    return pens.filter((p) => keys.has(`${p.Brand}|${p.PenId}`));
  }

  async getCompatibleTablets(pen: Pen): Promise<TabletWithRels[]> {
    const [tablets, compat] = await Promise.all([
      this.Tablets.toArray(),
      this.PenCompat.toArray(),
    ]);
    const compatTabletIds = new Set(
      compat.filter((c) => c.Brand === pen.Brand && c.PenId === pen.PenId).map((c) => c.TabletId),
    );
    return tablets.filter((t) => compatTabletIds.has(t.Model.Id));
  }

  async getTabletFamily(tablet: Tablet): Promise<TabletFamilyWithRels | null> {
    const familyRef = tablet.Model.Family;
    if (!familyRef) return null;
    const families = await this.TabletFamilies.toArray();
    return families.find((f) => f.EntityId === familyRef) ?? null;
  }

  async getPenFamily(pen: Pen): Promise<PenFamilyWithRels | null> {
    const familyRef = pen.PenFamily;
    if (!familyRef) return null;
    const families = await this.PenFamilies.toArray();
    return families.find((f) => f.EntityId === familyRef) ?? null;
  }

  async getTabletsInFamily(family: TabletFamily): Promise<TabletWithRels[]> {
    const tablets = await this.Tablets.toArray();
    return tablets.filter((t) => t.Model.Family === family.EntityId);
  }

  async getPensInFamily(family: PenFamily): Promise<PenWithRels[]> {
    const pens = await this.Pens.toArray();
    return pens.filter((p) => p.PenFamily === family.EntityId);
  }

  async getTabletsForBrand(brand: Brand): Promise<TabletWithRels[]> {
    const tablets = await this.Tablets.toArray();
    return tablets.filter((t) => t.Model.Brand === brand.BrandId);
  }

  async getPensForBrand(brand: Brand): Promise<PenWithRels[]> {
    const pens = await this.Pens.toArray();
    return pens.filter((p) => p.Brand === brand.BrandId);
  }

  /** The brand record for any entity that has a `Brand` field
   * (Tablet uses `Model.Brand`; others have a top-level `Brand`). */
  async getBrand(
    entity: { Brand?: string; Model?: { Brand?: string } },
  ): Promise<BrandWithRels | null> {
    const brandId = entity.Brand ?? entity.Model?.Brand;
    if (!brandId) return null;
    const brands = await this.Brands.toArray();
    return brands.find((b) => b.BrandId === brandId) ?? null;
  }

  async getPenForInventory(inv: InventoryPen): Promise<PenWithRels | null> {
    if (!inv.PenEntityId) return null;
    const pens = await this.Pens.toArray();
    return pens.find((p) => p.EntityId === inv.PenEntityId) ?? null;
  }

  async getTabletForInventory(inv: InventoryTablet): Promise<TabletWithRels | null> {
    if (!inv.TabletEntityId) return null;
    const tablets = await this.Tablets.toArray();
    return tablets.find((t) => t.Meta.EntityId === inv.TabletEntityId) ?? null;
  }

  async getPenForSession(s: PressureResponse): Promise<PenWithRels | null> {
    if (!s.PenEntityId) return null;
    const pens = await this.Pens.toArray();
    return pens.find((p) => p.EntityId === s.PenEntityId) ?? null;
  }

  async getTabletForSession(s: PressureResponse): Promise<TabletWithRels | null> {
    if (!s.TabletEntityId) return null;
    const tablets = await this.Tablets.toArray();
    return tablets.find((t) => t.Meta.EntityId === s.TabletEntityId) ?? null;
  }

  async getPenFamilyForSession(s: PressureResponse): Promise<PenFamilyWithRels | null> {
    if (!s.PenFamily) return null;
    const families = await this.PenFamilies.toArray();
    return families.find((f) => f.EntityId === s.PenFamily) ?? null;
  }

  async getPenForRange(m: PressureRange): Promise<PenWithRels | null> {
    if (!m.PenEntityId) return null;
    const pens = await this.Pens.toArray();
    return pens.find((p) => p.EntityId === m.PenEntityId) ?? null;
  }

  async getTabletForRange(m: PressureRange): Promise<TabletWithRels | null> {
    if (!m.TabletEntityId) return null;
    const tablets = await this.Tablets.toArray();
    return tablets.find((t) => t.Meta.EntityId === m.TabletEntityId) ?? null;
  }

  // --- Singleton resources (version.json, reference paper sizes) -----------
  //
  // These don't fit the brand-sharded collection pattern — each is a single
  // file. They're memoized on the DataSet so multiple consumers in a session
  // share one fetch. URL mode only today; disk mode throws because no
  // consumer currently needs these resources from disk (the CLI tools that
  // run in disk mode don't use version or paper sizes).

  /** Memoise a single-file load, but never keep a failure: a rejected
   * promise is evicted so one transient error doesn't stick for the
   * session (TheSevenPens/DrawTabDataExplorer#331). */
  private cachedFile<T>(key: string, load: () => Promise<T>): Promise<T> {
    let p = this.fileCache.get(key) as Promise<T> | undefined;
    if (!p) {
      p = load().catch((err: unknown) => {
        this.fileCache.delete(key);
        throw err;
      });
      this.fileCache.set(key, p);
    }
    return p;
  }

  /**
   * PenEntityId -> session count for Pen.PressureSessionCount. In URL mode
   * the build-time index in version.json answers this in ~3 KB; otherwise
   * (disk mode, or no index) count the raw sessions — ~1.5 MB over URL,
   * which is why the index exists (#346).
   */
  private async pressureSessionsByPen(
    rawSessions: () => Promise<PressureResponse[]>,
  ): Promise<ReadonlyMap<string, number>> {
    if (this.source.kind === "url") {
      const index = (await this.getVersion())?.indexes?.pressureSessionsByPen;
      if (index) return new Map(Object.entries(index));
    }
    return countBy(await rawSessions(), (s) => s.PenEntityId);
  }

  /**
   * The set of data files that exist, from version.json's `files` list
   * (generated at build time — see version-info.ts). URL mode only; null
   * when there is no manifest, in which case loaders probe every shard.
   */
  private fileManifest(): Promise<ReadonlySet<string> | null> {
    if (this.source.kind !== "url") return Promise.resolve(null);
    return this.cachedFile("manifest", async () => {
      const files = (await this.getVersion())?.files;
      return files ? new Set(files) : null;
    });
  }

  private requireUrlSource(resource: string): string {
    if (this.source.kind !== "url") {
      throw new Error(
        `DrawTabDataSet.${resource}() is only implemented for URL sources today. ` +
          `If you need disk-mode support, add a disk loader in drawtab-loader-node.ts.`,
      );
    }
    return this.source.baseUrl;
  }

  /** Load the dataset's `version.json` (schema version, commit, counts). */
  getVersion(): Promise<VersionInfo | null> {
    return this.cachedFile("Version", () => loadVersionFromURL(this.requireUrlSource("getVersion")));
  }

  /** Load the ISO A-series paper-size reference dataset. */
  getISOPaperSizes(): Promise<ISOPaperSize[]> {
    return this.cachedFile("ISOPaperSizes", () => loadISOPaperSizesFromURL(
      this.requireUrlSource("getISOPaperSizes"),
    ));
  }

  /** Load the US paper-size reference dataset. */
  getUSPaperSizes(): Promise<USPaperSize[]> {
    return this.cachedFile("USPaperSizes", () => loadUSPaperSizesFromURL(
      this.requireUrlSource("getUSPaperSizes"),
    ));
  }

  /** Load the IAF and MAX letter tiers. */
  getPressureTiers(): Promise<PressureTierScale[]> {
    return this.cachedFile("PressureTiers", () => loadPressureTiersFromURL(
      this.requireUrlSource("getPressureTiers"),
    ));
  }

  /** Load the Wacom update.xml product manifest. */
  getWacomUpdateProducts(): Promise<WacomUpdateProduct[]> {
    return this.cachedFile("WacomUpdateProducts", () => loadWacomUpdateProductsFromURL(
      this.requireUrlSource("getWacomUpdateProducts"),
    ));
  }

  /** Load the OpenTabletDriver config reference dataset (provenance + list). */
  getOtdConfig(): Promise<OTDConfigFile | null> {
    return this.cachedFile("OtdConfig", () => loadOtdConfigFromURL(
      this.requireUrlSource("getOtdConfig"),
    ));
  }

  /** Load the OTD→entity audit overlay (`"<otdFile>|<entityId>"` → verdict). */
  getOtdEntityAudit(): Promise<Record<string, OTDAuditStatus>> {
    return this.cachedFile("OtdEntityAudit", () => loadOtdEntityAuditFromURL(
      this.requireUrlSource("getOtdEntityAudit"),
    ));
  }

  /** Load the MacHollywood pen-compatibility capture (the page, structured). */
  getMacHollywood(): Promise<MacHollywoodDataset | null> {
    return this.cachedFile("MacHollywood", () => loadMacHollywoodFromURL(
      this.requireUrlSource("getMacHollywood"),
    ));
  }

  /** Load our EntityId mapping over that capture. */
  getMacHollywoodAnnotations(): Promise<MacHollywoodAnnotations | null> {
    return this.cachedFile("MacHollywoodAnnotations", () => loadMacHollywoodAnnotationsFromURL(
      this.requireUrlSource("getMacHollywoodAnnotations"),
    ));
  }

  /** Load the extracted doc-links review dataset (data/links/doc-links.json). */
  getDocLinks(): Promise<DocLink[]> {
    return this.cachedFile("DocLinks", () => loadDocLinksFromURL(this.requireUrlSource("getDocLinks")));
  }

  /**
   * Universal entity lookup by canonical EntityId (the same id that drives
   * `/entity/[entityId]` URLs).
   *
   *   ds.getEntity('wacom.tablet.pth-660')                    → Tablet | undefined
   *   ds.getEntity('wacom.pen.up-911e')                       → Pen | undefined
   *   ds.getEntity('wacom.driver.6.3.45-2_windows')           → Driver | undefined
   *   ds.getEntity('wacom.tabletfamily.wacomintuosprogen8')   → TabletFamily | undefined
   *   ds.getEntity('wacom.penfamily.wacomkpgen3')             → PenFamily | undefined
   *   ds.getEntity('wacom.session.wap.0001_2024-09-23')       → PressureResponse | undefined
   *   ds.getEntity('wacom')                                   → Brand | undefined
   *
   * The 2nd dot-segment selects the entity collection. Single-segment
   * ids without a `.` resolve to a Brand. Returns `undefined` for
   * unknown / typo'd ids; throws for the empty string.
   */
  async getEntity(entityId: string): Promise<unknown | undefined> {
    if (!entityId) throw new Error("getEntity: entityId must be a non-empty string");
    const parts = entityId.split(".");
    const entityType = parts.length === 1 ? "brand" : parts[1];
    switch (entityType) {
      case "brand":
        return this.Brands.find((b) => b.EntityId === entityId);
      case "tablet":
        return this.Tablets.find((t) => t.Meta.EntityId === entityId);
      case "pen":
        return this.Pens.find((p) => p.EntityId === entityId);
      case "driver":
        return this.Drivers.find((d) => d.EntityId === entityId);
      case "penfamily":
        return this.PenFamilies.find((f) => f.EntityId === entityId);
      case "tabletfamily":
        return this.TabletFamilies.find((f) => f.EntityId === entityId);
      case "session":
        return this.PressureResponse.find((s) => sessionEntityId(s) === entityId);
      default:
        return undefined;
    }
  }
}

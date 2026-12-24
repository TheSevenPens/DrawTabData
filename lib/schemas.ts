// Valibot schemas for all entity types. The TS interfaces in
// drawtab-loader.ts are inferred from these, so the schema is the
// single source of truth for both shape and runtime validation.
//
// Schemas use strictObject so unknown fields are flagged at parse
// time. Multi-valued fields (e.g. Model.IncludedPen) are arrays of
// strings. Cross-field rules (e.g. PENTABLET cannot have Display
// group) are enforced by v.rawCheck so data-quality flags it.
//
// Tablet fields are nested into groups:
//   Meta       — internal tracking (EntityId, _id, dates)
//   Model      — product identity (Brand, Name, Type, Year, ...)
//   Digitizer  — digitizer specs
//   Display    — display specs  (PENDISPLAY + STANDALONE only)
//   Physical     — physical dimensions and weight
//   OtherInputs  — buttons, dials, touch rings/strips, finger touch (all tablet types)
//   Connectivity — ports, attached cable, Bluetooth, Wi-Fi (all tablet types)
//   Power        — power input, consumption and output (all tablet types)
//   Standalone   — compute/battery/hardware (STANDALONE only)

import * as v from "valibot";

// --- Primitives & helpers ---

const TrimmedString = v.pipe(
  v.string(),
  v.check((s) => s === s.trim(), "value has leading/trailing whitespace"),
);

/** A string that, if non-empty, must parse as a number. */
const NumericString = v.pipe(
  TrimmedString,
  v.check(
    (s) => s === "" || !isNaN(Number(s)),
    "expected a numeric value",
  ),
);

const UuidString = v.pipe(TrimmedString, v.uuid("invalid UUID format"));
const IsoDateString = v.pipe(TrimmedString, v.isoTimestamp("invalid ISO 8601 date"));

const DayString = v.pipe(TrimmedString, v.isoDate("expected YYYY-MM-DD"));

const BrandEnum = v.picklist(["APPLE", "ASUS", "DIGIDRAW", "GAOMON", "HUION", "LAMY", "SAMSUNG", "STAEDTLER", "UGEE", "VEIKK", "WACOM", "XENCELABS", "XPPEN"]);
const YesNo = v.picklist(["YES", "NO"]);

// --- Shared sub-shapes ---

export const DimensionsSchema = v.strictObject({
  Width: v.optional(v.number()),
  Height: v.optional(v.number()),
  Depth: v.optional(v.number()),
});

// Body size. A spec that gives the depth as a range ("19~26.7 mm", thinnest to
// thickest point) stores the maximum in Depth and the minimum in DepthMin; a
// single depth value is treated as the maximum.
export const PhysicalDimensionsSchema = v.strictObject({
  Width: v.optional(v.number()),
  Height: v.optional(v.number()),
  Depth: v.optional(v.number()),
  DepthMin: v.optional(v.number()),
});

// Coverage: the share of the standard's gamut the panel reproduces, so it
// can never exceed 100%. Manufacturers also publish gamut *area* (the panel's
// gamut size relative to the standard, e.g. "120% sRGB"), which can exceed
// 100% and isn't comparable with coverage; that goes in ColorGamutAreas.
const Coverage = v.pipe(v.number(), v.minValue(0), v.maxValue(100, "gamut coverage can't exceed 100%; use ColorGamutAreas for area ratios"));
export const ColorGamutsSchema = v.strictObject({
  SRGB: v.optional(Coverage),
  ADOBERGB: v.optional(Coverage),
  DCIP3: v.optional(Coverage),
  DISPLAYP3: v.optional(Coverage),
  NTSC: v.optional(Coverage),
  REC709: v.optional(Coverage),
});

// Gamut area relative to each standard, in % (may exceed 100).
export const ColorGamutAreasSchema = v.strictObject({
  SRGB: v.optional(v.number()),
  ADOBERGB: v.optional(v.number()),
  DCIP3: v.optional(v.number()),
  DISPLAYP3: v.optional(v.number()),
  NTSC: v.optional(v.number()),
  REC709: v.optional(v.number()),
});

// --- Tablet group schemas ---

const MetaSchema = v.strictObject({
  EntityId: TrimmedString,
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

// One external reference link on a tablet/pen entity, curated from
// DrawingTabletDocs via the /links-review page. URL is a key — store it
// verbatim; the other fields are best-effort descriptors.
// MANUFACTURER* variants mark the single canonical manufacturer link that
// fills the derived Model.ProductLink / Model.UserManual accessors (at most one
// of each per tablet). Plain PRODUCTINFO / USERMANUAL are other/secondary
// product-info or manual links.
export const LinkTypeSchema = v.picklist([
  "REVIEW",
  "MANUFACTURERPRODUCTINFO",
  "PRODUCTINFO",
  "MANUFACTURERUSERMANUAL",
  "USERMANUAL",
  "STORE",
]);
// What the URL leads to. A stable classification (a manual PDF stays a PDF),
// derived from host + extension + Content-Type header — so a YouTube page counts
// as VIDEO even though it serves text/html.
export const LinkContentTypeSchema = v.picklist(["HTML", "PDF", "VIDEO", "IMAGE", "OTHER"]);

// Result of the last automated liveness check of a Link.URL:
//   OK=reachable · DEAD=gone (404/410) · BLOCKED=forbidden (403) ·
//   ERROR=timeout/DNS/5xx · REDIRECT=reachable but the stored URL now resolves
//   elsewhere (a stale-URL signal).
export const LinkCheckStatusSchema = v.picklist(["OK", "DEAD", "BLOCKED", "ERROR", "REDIRECT"]);

// Machine-collected provenance about a link, refreshed by the link-checker
// script (scripts/backfill-link-titles.mjs). Kept separate from the curatorial
// fields (Type/Title/Author) so a re-check just overwrites this block.
export const LinkCheckSchema = v.strictObject({
  Status: LinkCheckStatusSchema,
  CheckedAt: IsoDateString,
  HttpStatus: v.optional(v.number()),
  // For REDIRECT: the URL the stored URL now lands on.
  FinalUrl: v.optional(TrimmedString),
});

export const LinkSchema = v.strictObject({
  Type: LinkTypeSchema,
  URL: TrimmedString,
  Title: v.optional(TrimmedString),
  Author: v.optional(TrimmedString),
  PublishDate: v.optional(TrimmedString),
  ContentType: v.optional(LinkContentTypeSchema),
  Check: v.optional(LinkCheckSchema),
});

/** A dated assessment of support for one tablet model on one desktop OS. */
export const DriverSupportAssessmentSchema = v.strictObject({
  Status: v.picklist([
    "CURRENT", "ENDED", "UNVERIFIED", "CONFLICTING_EVIDENCE", "NOT_APPLICABLE", "SEPARATE_SOFTWARE",
  ]),
  FirstExplicitDropDriver: v.optional(v.pipe(TrimmedString, v.nonEmpty())),
  LatestVerifiedCompatibleDriver: v.optional(v.pipe(TrimmedString, v.nonEmpty())),
  CheckedOn: DayString,
  EvidenceUrls: v.array(v.pipe(TrimmedString, v.url())),
  Notes: v.optional(TrimmedString),
});

export const TabletDriverSupportSchema = v.strictObject({
  Windows: v.optional(DriverSupportAssessmentSchema),
  MacOS: v.optional(DriverSupportAssessmentSchema),
});

const ModelSchema = v.strictObject({
  Brand: BrandEnum,
  Id: TrimmedString,
  // Disambiguator appended to the derived EntityId as `_<IdSuffix>`,
  // for cases where the manufacturer reused Model.Id across generations
  // (e.g. Wacom CT-0405-U shipped in 1997, 2004, and 2005).
  IdSuffix: v.optional(TrimmedString),
  Name: TrimmedString,
  AlternateNames: v.optional(v.array(TrimmedString)),
  Type: v.picklist(["PENTABLET", "PENDISPLAY", "STANDALONE"]),
  ReleaseYear: TrimmedString,
  // Exact release date when known, ISO-8601 with variable precision:
  // "YYYY-MM-DD", "YYYY-MM", or "YYYY". ReleaseYear stays the canonical
  // year; ReleaseDate refines it where a press-release date is known.
  ReleaseDate: v.optional(TrimmedString),
  Audience: v.optional(v.picklist(["Consumer", "Enthusiast", "Professional"])),
  Family: v.optional(TrimmedString),
  IncludedPen: v.optional(v.array(TrimmedString)),
  // What ships in the retail box, one item per string as the manufacturer
  // lists it, quantity included (e.g. "Pen Nibs x 10"). Free text on purpose:
  // the included pen's structured link is IncludedPen.
  IncludedInBox: v.optional(v.array(TrimmedString)),
  // NOTE: the former ProductLink / UserManual fields were removed — the
  // canonical manufacturer product page / manual now lives as a single
  // MANUFACTURER* entry in Links, read via the tabletManufacturer* accessors.
  Status: v.optional(v.picklist(["ACTIVE", "AVAILABLE", "DISCONTINUED"])),
  // Wacom-only: matches a `sensorid` in data/wacom-update/products.json
  // and lets the Explorer surface the supported driver-version range.
  SensorId: v.optional(TrimmedString),
  // First driver version that supports this model, per platform (bare
  // version string, e.g. "6.3.20-3"). Source details live in DriverSupport;
  // absent when the initial compatible build has not been verified.
  FirstSupportedWindowsDriver: v.optional(TrimmedString),
  FirstSupportedMacOSDriver: v.optional(TrimmedString),
  // Last driver version that still supports this model, per platform (bare
  // version string, e.g. "6.3.46-2"). Source details live in DriverSupport;
  // absent while the model is still on the current driver. Windows and
  // macOS can differ — e.g. Intuos 4 is Win 6.3.41-1 vs macOS 6.3.41-2.
  LastSupportedWindowsDriver: v.optional(TrimmedString),
  LastSupportedMacOSDriver: v.optional(TrimmedString),
  DriverSupport: v.optional(TabletDriverSupportSchema),
  // External reference links (reviews, product pages, manuals, …), curated
  // from DrawingTabletDocs via /links-review. See LinkSchema.
  Links: v.optional(v.array(LinkSchema)),
  Notes: v.optional(TrimmedString),
});

const DigitizerSchema = v.strictObject({
  Type: v.optional(v.picklist(["PASSIVE_EMR", "ACTIVE_EMR"])),
  PressureLevels: v.optional(NumericString),
  Dimensions: v.optional(DimensionsSchema),
  Density: v.optional(NumericString),
  // ReportRate is the wired rate (or the only rate the spec gives);
  // ReportRateBluetooth is the rate over Bluetooth when the spec lists it separately.
  ReportRate: v.optional(NumericString),
  ReportRateBluetooth: v.optional(NumericString),
  Tilt: v.optional(NumericString),
  AccuracyCenter: v.optional(NumericString),
  AccuracyCorner: v.optional(NumericString),
  // A spec that gives hover as a range ("10~20 mm") stores the maximum in
  // MaxHover and the minimum in MaxHoverMin; a single value is the maximum.
  MaxHover: v.optional(NumericString),
  MaxHoverMin: v.optional(NumericString),
});

const DisplaySchema = v.strictObject({
  PixelDimensions: v.optional(DimensionsSchema),
  PanelTech: v.optional(v.picklist(["IPS", "TFT", "AHVA", "OLED", "H-IPS", "MVA"])),
  Brightness: v.optional(NumericString),
  BrightnessPeak: v.optional(NumericString),
  Contrast: v.optional(NumericString),
  // Native panel depth. ColorBitDepthFRC is the depth the manufacturer
  // claims with FRC dithering ("8-bit + FRC" = 8 native, 10 with FRC); set
  // only when the spec says FRC (or claims 1.07B colors on an 8-bit panel).
  ColorBitDepth: v.optional(v.picklist(["6", "8", "10"])),
  ColorBitDepthFRC: v.optional(v.picklist(["8", "10"])),
  ColorGamuts: v.optional(ColorGamutsSchema),
  ColorGamutAreas: v.optional(ColorGamutAreasSchema),
  Lamination: v.optional(YesNo),
  AntiGlare: v.optional(v.picklist(["AGFILM", "ETCHEDGLASS", "FILM"])),
  // Coatings on top of the anti-glare surface, as the manufacturer lists them
  // (e.g. "AG + AF glass"). AntiGlare says how the matte surface is made;
  // these say which coatings sit on it.
  AntiFingerprint: v.optional(YesNo),
  AntiReflection: v.optional(YesNo),
  ResponseTime: v.optional(NumericString),
  RefreshRate: v.optional(NumericString),
  ViewingAngleHorizontal: v.optional(NumericString),
  ViewingAngleVertical: v.optional(NumericString),
});

/** A VESA mounting-hole pattern in mm, "<width>x<height>", e.g. "100x100". */
const VesaPatternString = v.pipe(
  TrimmedString,
  v.regex(/^\d+(\.\d+)?x\d+(\.\d+)?$/, 'expected a VESA pattern like "100x100"'),
);

const PhysicalSchema = v.strictObject({
  Dimensions: v.optional(PhysicalDimensionsSchema),
  Weight: v.optional(NumericString),
  WeightInclStand: v.optional(YesNo),
  /** Whether the device can be VESA-mounted. */
  VesaMount: v.optional(YesNo),
  /** VESA pattern(s) the manufacturer states; several if it lists several. */
  VesaPattern: v.optional(v.array(VesaPatternString)),
  /** BUILT-IN fold-out legs attached to the device (not a separate stand). */
  Legs: v.optional(YesNo),
  /** A separate stand ships in the box (e.g. Huion ST100). Unrelated to Legs. */
  IncludedStand: v.optional(YesNo),
});

/**
 * Inputs other than the pen. Allowed on every tablet type; an absent key
 * means unknown, and a count of "0" means explicitly none. Counting rules
 * (what is a button, the XP-Pen double-wheel hybrid) are in docs/FIELDS.txt.
 * The group name is under discussion (DrawTabData #48).
 */
const OtherInputsSchema = v.strictObject({
  /** Programmable buttons you can assign a shortcut to (ExpressKeys, shortcut
   *  keys). Fixed-function keys are counted separately below. */
  Buttons: v.optional(NumericString),
  /** Fixed multimedia keys (volume, play/pause, ...), not programmable. */
  MultimediaKeys: v.optional(NumericString),
  /** Scroll wheels / scrollers that are not rotary dials. */
  Scrollers: v.optional(NumericString),
  /** Keys that switch between sets of button functions (Huion "Group Keys");
   *  not assignable to shortcuts, so not counted in Buttons. */
  SwitcherKeys: v.optional(NumericString),
  /** Mechanical rotary dials / wheels. */
  Dials: v.optional(NumericString),
  /** Touch-sensitive (capacitive) rings. */
  TouchRings: v.optional(NumericString),
  /** Touch-sensitive strips or bars. */
  TouchStrips: v.optional(NumericString),
  /** Finger touch on the drawing surface. */
  Touch: v.optional(YesNo),
});

/** Physical connector types, for Connectivity.Ports and AttachedCable. */
export const PORT_TYPES = [
  "USB_C",
  "MICRO_USB",
  "MINI_USB",
  "USB_A",
  "USB_B",
  "LIGHTNING",
  "HDMI",
  "MINI_HDMI",
  "DISPLAYPORT",
  "MINI_DISPLAYPORT",
  "DVI",
  "VGA",
  "DC_POWER",
  "AUDIO_3_5MM",
  "SERIAL",
  "ADB",
  "PROPRIETARY",
] as const;
export const PortTypeSchema = v.picklist(PORT_TYPES);
export type PortType = v.InferOutput<typeof PortTypeSchema>;

/** Human-readable label for each PortType, for display and docs. */
export const PORT_TYPE_LABELS: Readonly<Record<PortType, string>> = {
  USB_C: "USB-C",
  MICRO_USB: "Micro-USB",
  MINI_USB: "Mini-USB",
  USB_A: "USB-A",
  USB_B: "USB-B",
  LIGHTNING: "Lightning",
  HDMI: "HDMI",
  MINI_HDMI: "Mini HDMI",
  DISPLAYPORT: "DisplayPort",
  MINI_DISPLAYPORT: "Mini DisplayPort",
  DVI: "DVI",
  VGA: "VGA",
  DC_POWER: "DC power",
  AUDIO_3_5MM: "3.5 mm audio",
  SERIAL: "Serial",
  ADB: "ADB",
  PROPRIETARY: "Proprietary",
};

/** One physical port on the device. Detail qualifies it, e.g. "Thunderbolt 4". */
export const PortSchema = v.strictObject({
  Type: PortTypeSchema,
  Detail: v.optional(TrimmedString),
});

/**
 * How the tablet connects. Allowed on every tablet type.
 *
 * Ports lists ONE ENTRY PER PHYSICAL PORT (two USB-C ports are two entries).
 * AttachedCable lists the connector(s) at the computer end of a permanently
 * attached (captive) cable; a splitter cable lists several. For both, []
 * means explicitly none and an absent key means unknown.
 */
const ConnectivitySchema = v.strictObject({
  Ports: v.optional(v.array(PortSchema)),
  AttachedCable: v.optional(v.array(PortTypeSchema)),
  Bluetooth: v.optional(YesNo),
  BluetoothVersion: v.optional(NumericString),
  Wifi: v.optional(TrimmedString),
});

// Power the tablet takes and gives, as the manufacturer states it. All values
// are numeric strings in the units named by the field. Input* is what the
// tablet itself needs (its DC/USB input, e.g. 12 V 1.5 A); Adapter* is the
// power adapter in the box; Output* is power the tablet supplies to a
// connected device (e.g. USB-C power delivery to a laptop). Input*/AltInput* are
// the main and an alternative way to power the tablet. Battery fields for
// standalone devices stay in Standalone.
// How a power input is supplied: the AC power adapter, or the computer's
// USB-C Power Delivery port / a plain USB port.
export const POWER_SOURCES = ["ADAPTER", "USB_PD", "USB"] as const;
const PowerSourceSchema = v.picklist(POWER_SOURCES);

const PowerSchema = v.strictObject({
  InputVoltage: v.optional(NumericString),
  InputCurrent: v.optional(NumericString),
  InputWatts: v.optional(NumericString),
  InputSource: v.optional(PowerSourceSchema),
  // A second way to power the same tablet (e.g. USB-C PD from the computer
  // vs the AC adapter), for displays whose spec lists both.
  AltInputVoltage: v.optional(NumericString),
  AltInputCurrent: v.optional(NumericString),
  AltInputSource: v.optional(PowerSourceSchema),
  ConsumptionWatts: v.optional(NumericString),
  ConsumptionMaxWatts: v.optional(NumericString),
  StandbyWatts: v.optional(NumericString),
  AdapterWatts: v.optional(NumericString),
  OutputWatts: v.optional(NumericString),
});

const StandaloneSchema = v.strictObject({
  OS: v.optional(TrimmedString),
  Processor: v.optional(TrimmedString),
  GPU: v.optional(TrimmedString),
  RAM: v.optional(NumericString),
  Storage: v.optional(NumericString),
  ExpandableStorage: v.optional(YesNo),
  MemoryCardSlot: v.optional(TrimmedString),
  BatteryCapacity: v.optional(NumericString),
  BatteryLife: v.optional(NumericString),
  BatteryChargingWatts: v.optional(NumericString),
  Speakers: v.optional(YesNo),
  FrontCamera: v.optional(NumericString),
  RearCamera: v.optional(NumericString),
});

/**
 * Tablet schema with nested field groups. Display and Standalone groups
 * are optional objects — absent on tablet types that don't use them.
 * Cross-group rules are enforced by v.rawCheck.
 */
export const TabletSchema = v.pipe(
  v.strictObject({
    Meta: MetaSchema,
    Model: ModelSchema,
    Digitizer: v.optional(DigitizerSchema),
    Display: v.optional(DisplaySchema),
    Physical: v.optional(PhysicalSchema),
    OtherInputs: v.optional(OtherInputsSchema),
    Connectivity: v.optional(ConnectivitySchema),
    Power: v.optional(PowerSchema),
    Standalone: v.optional(StandaloneSchema),
  }),
  v.rawCheck(({ dataset, addIssue }) => {
    if (!dataset.typed) return;
    const val = dataset.value;
    const {
      DriverSupport: support,
      FirstSupportedWindowsDriver,
      FirstSupportedMacOSDriver,
      LastSupportedWindowsDriver,
      LastSupportedMacOSDriver,
    } = val.Model;
    if (support && !support.Windows && !support.MacOS) {
      addIssue({ message: "Model.DriverSupport must contain an OS assessment" });
    }
    for (const [os, assessment, first, last] of [
      ["Windows", support?.Windows, FirstSupportedWindowsDriver, LastSupportedWindowsDriver],
      ["MacOS", support?.MacOS, FirstSupportedMacOSDriver, LastSupportedMacOSDriver],
    ] as const) {
      if (!assessment) continue;
      if (first && (assessment.Status === "NOT_APPLICABLE" || assessment.Status === "SEPARATE_SOFTWARE")) {
        addIssue({ message: `Model.DriverSupport.${os}: a first-supported driver is not allowed for ${assessment.Status}` });
      }
      if ((assessment.Status === "ENDED") !== Boolean(last)) {
        addIssue({ message: `Model.DriverSupport.${os}: a last-supported driver is required for ENDED and only allowed for ENDED` });
      }
      if (assessment.FirstExplicitDropDriver && assessment.Status !== "ENDED") {
        addIssue({ message: `Model.DriverSupport.${os}: a drop driver requires ENDED` });
      }
      if (assessment.LatestVerifiedCompatibleDriver &&
        assessment.Status !== "CURRENT" && assessment.Status !== "UNVERIFIED") {
        addIssue({ message: `Model.DriverSupport.${os}: a latest verified build requires CURRENT or UNVERIFIED` });
      }
      if (assessment.Status !== "UNVERIFIED" && assessment.EvidenceUrls.length === 0) {
        addIssue({ message: `Model.DriverSupport.${os}: evidence is required for an assessed status other than UNVERIFIED` });
      }
    }
    if (val.Model.Type === "PENTABLET" && val.Display !== undefined) {
      addIssue({ message: "Display group present on a PENTABLET" });
    }
    if (val.Model.Type !== "STANDALONE" && val.Standalone !== undefined) {
      addIssue({ message: "Standalone group present on a non-STANDALONE tablet" });
    }
  }),
);

export const TabletFileSchema = v.strictObject({
  DrawingTablets: v.array(TabletSchema),
});

// --- Pen ---

export const PenTechEnum = v.picklist(["PASSIVE_EMR", "ACTIVE_EMR", "APPLE_PENCIL", "ACTIVE_CAPACITIVE"]);

// A finer classification within PenTech. UDEMR (on PASSIVE_EMR pens such as
// the Samsung S Pen, LAMY, STAEDTLER, ASUS MPA01 and Wacom One pens)
// replaced the "UDEMR" tag those pens used to carry.
// Huion PenTech generations are manufacturer-specific EMR subtypes.
export const PenTechSubtypeEnum = v.picklist([
  "UDEMR",
  "HUION_PENTECH_1_0",
  "HUION_PENTECH_1_1",
  "HUION_PENTECH_2_0",
  "HUION_PENTECH_3_0",
  "HUION_PENTECH_3_0_PLUS",
  "HUION_PENTECH_4_0",
]);

export const PenSchema = v.strictObject({
  EntityId: TrimmedString,
  Brand: BrandEnum,
  PenId: TrimmedString,
  PenName: TrimmedString,
  PenFamily: TrimmedString,
  ReleaseYear: TrimmedString,
  PenTech: v.optional(PenTechEnum),
  PenTechSubtype: v.optional(PenTechSubtypeEnum),
  ButtonCount: v.optional(NumericString),
  PressureSensitive: v.optional(YesNo),
  PressureLevels: v.optional(NumericString),
  Wheel: v.optional(YesNo),
  Eraser: v.optional(YesNo),
  Shape: v.optional(v.picklist(["THIN", "STANDARD"])),
  Weight: v.optional(NumericString),
  Length: v.optional(NumericString),
  Diameter: v.optional(NumericString),
  Tilt: v.optional(YesNo),
  BarrelRotation: v.optional(YesNo),
  Hover: v.optional(YesNo),
  // Initial Activation Force (gf) — minimum force required for the pen
  // tip to start registering pressure. Lower is better. (Manufacturer
  // spec — distinct from the per-session estimated Piaf.)
  IAF: v.optional(NumericString),
  Tags: v.optional(v.array(TrimmedString)),
  Notes: v.optional(TrimmedString),
  // External reference links, curated from DrawingTabletDocs. See LinkSchema.
  Links: v.optional(v.array(LinkSchema)),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

// --- Families ---

const FamilyFields = {
  EntityId: TrimmedString,
  Brand: BrandEnum,
  FamilyName: TrimmedString,
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
};

export const PenFamilySchema = v.strictObject(FamilyFields);
export const TabletFamilySchema = v.strictObject({
  ...FamilyFields,
  ModelPattern: v.optional(TrimmedString),
});

// --- Driver ---

// A tagged date is a documented posting, a best estimate, or a latest-possible
// release date supported by a dated observation of the exact build.
export const DriverReleaseDateEvidenceEnum = v.picklist(["DOCUMENTED", "ESTIMATED", "KNOWN_BY"]);

export const DriverSchema = v.pipe(v.strictObject({
  EntityId: TrimmedString,
  Brand: BrandEnum,
  DriverVersion: TrimmedString,
  DriverUID: TrimmedString,
  OSFamily: TrimmedString,
  ReleaseDate: TrimmedString,
  ReleaseDateEvidence: v.optional(DriverReleaseDateEvidenceEnum),
  DriverURLWacom: TrimmedString,
  DriverURLVendor: v.optional(TrimmedString),
  SourceURL: v.optional(TrimmedString),
  Notes: v.optional(TrimmedString),
  DriverURLArchiveDotOrg: TrimmedString,
  ReleaseNotesURL: TrimmedString,
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
}), v.check(
  (driver) => !driver.ReleaseDateEvidence ||
    (v.safeParse(DayString, driver.ReleaseDate).success && !!driver.SourceURL),
  "a driver release date evidence label requires a YYYY-MM-DD date and source URL",
));

// --- Software (community drivers, driver front-ends, apps) ---
//
// One record per software *product*, kept in data/software/software.json.
// Not to be confused with Driver above, which is one vendor driver
// *release*. EntityId is `<publisher>.software.<slug>`: the first segment is
// the publisher (a GitHub owner, or a brand code when a tablet brand
// publishes it), not a BrandEnum value. See docs/SOFTWARE.md.

export const SOFTWARE_KINDS = ["DRIVER", "DRIVER_FRONTEND", "DRIVER_PATCH", "APP", "UTILITY"] as const;
export const SoftwareKindEnum = v.picklist(SOFTWARE_KINDS);
/** Kinds that sit in the tablet-driver stack (the Explorer's drivers tab). */
export const DRIVER_SOFTWARE_KINDS: readonly string[] = ["DRIVER", "DRIVER_FRONTEND", "DRIVER_PATCH"];
/** Kinds listed as apps (the Explorer's apps tab); only these carry Categories / Pricing. */
export const APP_SOFTWARE_KINDS: readonly string[] = ["APP", "UTILITY"];

// What an app is for. The first nine follow the headings of the docs'
// list-of-apps page; an app may have several.
export const SOFTWARE_CATEGORIES = [
  "PAINTING_2D", "PIXEL_ART", "SKETCHING", "VECTOR", "MODELING_3D", "PHOTO_EDITING",
  "PRESENTING", "DIAGRAMMING", "NOTE_TAKING", "ANIMATION",
] as const;
export const SoftwareCategoryEnum = v.picklist(SOFTWARE_CATEGORIES);

// FREEMIUM: free with paid features or tiers. Pricing is a list: an app
// sold both ways (Clip Studio Paint: perpetual licence or subscription)
// lists both, and ONE_TIME covers perpetual licences. Set only when known;
// detail (store price differences, plan costs) goes in PricingNote.
export const SOFTWARE_PRICING = ["FREE", "ONE_TIME", "SUBSCRIPTION", "FREEMIUM"] as const;
export const SoftwarePricingEnum = v.picklist(SOFTWARE_PRICING);

export const SOFTWARE_ORIGINS = ["COMMUNITY", "VENDOR", "COMMERCIAL"] as const;
export const SoftwareOriginEnum = v.picklist(SOFTWARE_ORIGINS);

export const SOFTWARE_PLATFORMS = ["WINDOWS", "MACOS", "LINUX", "ANDROID", "IOS", "IPADOS", "CHROMEOS", "WEB"] as const;
export const SoftwarePlatformEnum = v.picklist(SOFTWARE_PLATFORMS);

export const SOFTWARE_STATUSES = ["ACTIVE", "BETA", "ALPHA", "EXPERIMENTAL", "ARCHIVED", "DISCONTINUED"] as const;
export const SoftwareStatusEnum = v.picklist(SOFTWARE_STATUSES);

// How a project relates to the one it builds on:
//   FRONTEND    UI over the other project's running driver/daemon
//   FORK        forked or modified copy of its code
//   PORT        the same code brought to another OS or architecture
//   PATCH       extends the other driver in place (kernel module, HID-BPF)
//   DATA        reuses its device configs or tablet data, not its runtime
//   REFERENCE   used as a guide (parser, techniques), no shared runtime
//   WHITE_LABEL the same product sold under another name
export const SOFTWARE_RELATIONSHIPS = ["FRONTEND", "FORK", "PORT", "PATCH", "DATA", "REFERENCE", "WHITE_LABEL"] as const;
export const SoftwareRelationshipEnum = v.picklist(SOFTWARE_RELATIONSHIPS);
/** Relationships that mean "built on an existing driver" rather than a new one. */
export const BUILT_ON_RELATIONSHIPS: readonly string[] = ["FRONTEND", "FORK", "PORT", "PATCH", "WHITE_LABEL"];

// ALL_OF_BASE: every tablet the project it builds on supports (e.g. all OTD
// tablets). BROAD: many tablets across brands, without a fixed list.
// SPECIFIC: only the tablets in Targets.
export const SOFTWARE_TARGET_SCOPES = ["ALL_OF_BASE", "BROAD", "SPECIFIC"] as const;
export const SoftwareTargetScopeEnum = v.picklist(SOFTWARE_TARGET_SCOPES);

export const SOFTWARE_AI_ASSISTANCE = ["DISCLOSED", "NOT_DISCLOSED"] as const;
export const SoftwareAIAssistanceEnum = v.picklist(SOFTWARE_AI_ASSISTANCE);

/** YYYY, YYYY-MM or YYYY-MM-DD. */
const PartialDateString = v.pipe(
  TrimmedString,
  v.regex(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/, "expected YYYY, YYYY-MM or YYYY-MM-DD"),
);

export const SoftwareBasedOnSchema = v.strictObject({
  SoftwareId: TrimmedString,
  Relationship: SoftwareRelationshipEnum,
});

export const SoftwareTargetSchema = v.strictObject({
  // Set when DrawTabData has the tablet; otherwise Label alone.
  TabletEntityId: v.optional(TrimmedString),
  Label: v.pipe(TrimmedString, v.nonEmpty()),
  // TESTED: the maintainer says they tested it. LISTED: named as supported
  // but not confirmed on hardware.
  Tested: v.optional(v.picklist(["TESTED", "LISTED"])),
});

export const SoftwareSchema = v.pipe(v.strictObject({
  EntityId: TrimmedString,
  Name: v.pipe(TrimmedString, v.nonEmpty()),
  Publisher: v.pipe(TrimmedString, v.nonEmpty()),
  Kind: SoftwareKindEnum,
  Origin: SoftwareOriginEnum,
  Platforms: v.array(SoftwarePlatformEnum),
  PlatformNotes: v.optional(TrimmedString),
  FirstReleaseDate: v.optional(PartialDateString),
  Status: v.optional(SoftwareStatusEnum),
  Categories: v.optional(v.array(SoftwareCategoryEnum)),
  Pricing: v.optional(v.pipe(v.array(SoftwarePricingEnum), v.minLength(1))),
  PricingNote: v.optional(TrimmedString),
  // An SPDX id (MIT, GPL-3.0, ...) or CUSTOM / SOURCE_AVAILABLE /
  // PROPRIETARY / UNSPECIFIED.
  License: v.optional(TrimmedString),
  LicenseNote: v.optional(TrimmedString),
  RepoURL: v.optional(TrimmedString),
  HomepageURL: v.optional(TrimmedString),
  BasedOn: v.optional(v.array(SoftwareBasedOnSchema)),
  // The detail BasedOn can't hold ("credits OTD device data and libwacom").
  RelationshipNote: v.optional(TrimmedString),
  TargetScope: v.optional(SoftwareTargetScopeEnum),
  Targets: v.optional(v.array(SoftwareTargetSchema)),
  // Short name for a long Targets list ("Legacy Wacom serial tablets"), shown
  // in list views in place of the tablets.
  TargetSummary: v.optional(v.pipe(TrimmedString, v.nonEmpty())),
  TargetNote: v.optional(TrimmedString),
  TechStack: v.optional(v.array(TrimmedString)),
  AIAssistance: v.optional(SoftwareAIAssistanceEnum),
  AIAssistanceNote: v.optional(TrimmedString),
  Links: v.optional(v.array(LinkSchema)),
  // The project's own documentation, wherever its maintainers publish it.
  DocsURL: v.optional(TrimmedString),
  // Documentation for this software on docs.sevenpens.com, written in addition
  // to the official docs. Not for pages that only list or mention it.
  DocsPage: v.optional(TrimmedString),
  LastReviewed: v.optional(DayString),
  Notes: v.optional(TrimmedString),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
}), v.rawCheck(({ dataset, addIssue }) => {
  if (!dataset.typed) return;
  const s = dataset.value;
  if (!APP_SOFTWARE_KINDS.includes(s.Kind)) {
    for (const field of ["Categories", "Pricing", "PricingNote"] as const) {
      if (s[field] !== undefined) addIssue({ message: `${field} is only for app kinds (${s.Kind})` });
    }
  }
  if (s.TargetScope === "SPECIFIC" && !s.Targets?.length) {
    addIssue({ message: "TargetScope SPECIFIC needs at least one Targets entry" });
  }
  if (s.TargetSummary && !s.Targets?.length) {
    addIssue({ message: "TargetSummary needs the Targets it summarises" });
  }
  if (s.TargetScope === "ALL_OF_BASE" && !s.BasedOn?.length) {
    addIssue({ message: "TargetScope ALL_OF_BASE needs a BasedOn project" });
  }
}));

export const SoftwareFileSchema = v.strictObject({ Software: v.array(SoftwareSchema) });

// --- Brand ---

export const BrandSchema = v.strictObject({
  EntityId: TrimmedString,
  BrandId: TrimmedString,
  BrandName: TrimmedString,
  SiteURL: TrimmedString,
  Country: TrimmedString,
  FoundedYear: v.optional(TrimmedString),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

// --- Pen compat (grouped form on disk) ---

export const PenCompatGroupedSchema = v.strictObject({
  Brand: BrandEnum,
  PenId: TrimmedString,
  TabletIds: v.array(TrimmedString),
});

// --- Pressure response ---

export const PressureResponseSchema = v.strictObject({
  // Stored, and checked against Brand/InventoryId/Date(/IdSuffix) by
  // data-quality — see lib/pressure/session-id.ts.
  EntityId: TrimmedString,
  Brand: BrandEnum,
  PenEntityId: TrimmedString,
  PenFamily: TrimmedString,
  InventoryId: TrimmedString,
  Date: TrimmedString,
  // Disambiguator appended to the derived EntityId as `_<IdSuffix>`, for a
  // pen measured more than once on the same day (usually the device's model
  // id, e.g. "galaxybook5pro360").
  IdSuffix: v.optional(TrimmedString),
  User: TrimmedString,
  TabletEntityId: TrimmedString,
  Driver: TrimmedString,
  OS: TrimmedString,
  Notes: TrimmedString,
  Records: v.array(v.tuple([v.number(), v.number()])),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

// --- Pressure range (direct IAF / MAX endpoint measurements) ---
//
// A single *direct* endpoint measurement of a physical pen unit, captured by
// an external measurement tool. Distinct from PressureResponse — which stores
// a full force↔pressure curve and yields *estimated* Piaf/Pmax: these are the
// *measured* IAF / MAX values. One row = one metric reading. Repeats (same
// unit / metric / date on different tablets, drivers, or trials) are allowed;
// `_id` is the unique key. The activation force can depend on the tablet /
// driver / OS, so those are captured alongside the value.
export const PressureRangeMetricSchema = v.picklist(["IAF", "MAX"]);

export const PressureRangeSchema = v.strictObject({
  Brand: BrandEnum,
  // Pen model EntityId — derived from PenInventoryId at write time.
  PenEntityId: TrimmedString,
  // Physical pen unit, e.g. "WAP.0001".
  PenInventoryId: TrimmedString,
  Metric: PressureRangeMetricSchema,
  // Measured force in gram-force, string-encoded like other scalar fields.
  Value: NumericString,
  Date: TrimmedString,
  // Tablet *model* EntityId the measurement was taken on.
  TabletEntityId: TrimmedString,
  // Physical tablet *unit* used (e.g. "WAT.0001") — the inventory-tablet
  // counterpart to PenInventoryId. Optional; populated later.
  TabletInventoryId: v.optional(TrimmedString),
  Driver: TrimmedString,
  OS: TrimmedString,
  // Provenance: which tool / method produced the reading.
  Method: TrimmedString,
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

export const PressureRangeFileSchema = v.strictObject({
  PressureRange: v.array(PressureRangeSchema),
});

// --- Recommendations (Seven Pens ratings, notes and lists) ---
//
// Editorial records about a tablet or pen, kept per publisher like inventory
// (data/recommendations/sevenpens-*.json). Every record is dated and never
// edited: to re-rate a device, add a rating. A device's current rating is
// its newest non-DELISTED rating; records imported from the old docs pages
// carry the page they came from as Context, and the current rating is the
// newest across contexts. See docs/RECOMMENDATIONS.md.
export const RatingEnum = v.picklist(["EXCELLENT", "VERY GOOD", "GOOD", "OK", "AVOID", "DELISTED"]);
export const RATINGS = ["EXCELLENT", "VERY GOOD", "GOOD", "OK", "AVOID", "DELISTED"] as const;

const RecordMeta = {
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
};

export const RatingSchema = v.strictObject({
  // Tablet or pen EntityId.
  EntityId: TrimmedString,
  Brand: BrandEnum,
  Date: DayString,
  Rating: RatingEnum,
  // The label as first published, when it has since been renamed (DECENT -> OK).
  OriginalRating: v.optional(TrimmedString),
  // The docs page an imported rating came from, e.g. "pen-display-recs-medium".
  Context: v.optional(TrimmedString),
  // SPECS_ONLY: rated from the published specs, before Seven had used it.
  Basis: v.optional(v.picklist(["SPECS_ONLY"])),
  Source: TrimmedString,
  ...RecordMeta,
});
export const RatingFileSchema = v.strictObject({ Ratings: v.array(RatingSchema) });

export const RecommendationNoteSchema = v.strictObject({
  EntityId: TrimmedString,
  Brand: BrandEnum,
  Date: DayString,
  Kind: v.picklist(["INFO", "TIP", "WARNING"]),
  Text: TrimmedString,
  ...RecordMeta,
});
export const RecommendationNoteFileSchema = v.strictObject({ Notes: v.array(RecommendationNoteSchema) });

export const RecommendationListSchema = v.strictObject({
  EntityId: TrimmedString,
  Brand: BrandEnum,
  Date: DayString,
  // A curated list the device is on, e.g. BEGINNER (good first tablets).
  List: v.picklist(["BEGINNER"]),
  ...RecordMeta,
});
export const RecommendationListFileSchema = v.strictObject({ Lists: v.array(RecommendationListSchema) });

// --- Prices (dated price observations) ---
//
// One record per price seen: a store listing on a date, or a launch
// announcement. Never edited: a later price check adds records, so the
// history accumulates. Amounts are in Currency and never converted.
// Imported by scripts/import-prices.py. See docs/PRICES.md.
export const PriceKindEnum = v.picklist(["LAUNCH", "RETAIL", "LIST", "CURRENT"]);

export const PriceSchema = v.strictObject({
  EntityId: TrimmedString,
  Brand: BrandEnum,
  // LAUNCH: launch MSRP or announced price. RETAIL: dated store price, not
  // MSRP. LIST: later list / compare-at price. CURRENT: advertised new
  // retail price on the date checked.
  Kind: PriceKindEnum,
  Amount: NumericString,
  // ISO 4217 code, e.g. USD.
  Currency: v.pipe(TrimmedString, v.regex(/^[A-Z]{3}$/, "expected an ISO 4217 currency code")),
  // When the price applied: YYYY-MM-DD or YYYY-MM (see DatePrecision).
  // Missing when the source gives no date.
  Date: v.optional(v.pipe(TrimmedString, v.regex(/^\d{4}-\d{2}(-\d{2})?$/, "expected YYYY-MM-DD or YYYY-MM"))),
  DatePrecision: v.optional(v.picklist(["day", "month"])),
  // When the researcher looked.
  CheckedOn: DayString,
  Seller: v.optional(TrimmedString),
  Market: v.optional(TrimmedString),
  Basis: v.optional(TrimmedString),
  Package: v.optional(TrimmedString),
  Availability: v.optional(TrimmedString),
  URL: v.optional(TrimmedString),
  Note: v.optional(v.string()),
  // The record the research picked as the headline price of its Kind.
  Primary: v.boolean(),
  // Row id in the research workbook's evidence sheet, when there is one.
  EvidenceId: v.optional(TrimmedString),
  Source: TrimmedString,
  ...RecordMeta,
});
export const PriceFileSchema = v.strictObject({ Prices: v.array(PriceSchema) });

// --- Inventory ---

/** A single defect entry on a per-unit inventory record. */
const DefectEntrySchema = v.strictObject({
  Kind: TrimmedString,
  Notes: TrimmedString,
});

export const InventoryPenSchema = v.strictObject({
  PenEntityId: TrimmedString,
  Brand: TrimmedString,
  PenTech: TrimmedString,
  PenTechSubtype: TrimmedString,
  InventoryId: TrimmedString,
  WithTabletInventoryId: TrimmedString,
  Notes: TrimmedString,
  Tags: v.optional(v.array(TrimmedString)),
  Defects: v.optional(v.array(DefectEntrySchema)),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

export const InventoryPenFileSchema = v.strictObject({
  InventoryPens: v.array(InventoryPenSchema),
});

export const InventoryTabletSchema = v.strictObject({
  TabletEntityId: TrimmedString,
  Brand: TrimmedString,
  ModelId: TrimmedString,
  ModelName: TrimmedString,
  TabletType: v.picklist(["PENTABLET", "PENDISPLAY", "STANDALONE"]),
  InventoryId: TrimmedString,
  // Manufacturer serial for this physical unit. Optional: every unit
  // recorded before this field existed simply has none, and an absent
  // serial means "not recorded" rather than "blank".
  SerialNumber: v.optional(TrimmedString),
  Vendor: TrimmedString,
  OrderDate: TrimmedString,
  Notes: TrimmedString,
  Tags: v.optional(v.array(TrimmedString)),
  Defects: v.optional(v.array(DefectEntrySchema)),
  _id: UuidString,
  _CreateDate: IsoDateString,
  _ModifiedDate: IsoDateString,
});

export const InventoryTabletFileSchema = v.strictObject({
  InventoryTablets: v.array(InventoryTabletSchema),
});

// --- Wacom-update product manifest (data/wacom-update/products.json) ---

/** One product entry from Wacom's update.xml manifest, listing the
 * driver-version range that supports a given sensor / model. */
export const WacomUpdateProductSchema = v.strictObject({
  name: TrimmedString,
  sensorid: v.nullable(TrimmedString),
  model: v.nullable(TrimmedString),
  drivermin: v.nullable(TrimmedString),
  drivermax: v.nullable(TrimmedString),
  platforms: v.array(v.picklist(["Windows", "MacOS"])),
});

// --- OpenTabletDriver configs (data/otd/otd-tablets.json) ---

/** One USB identifier from an OTD config's DigitizerIdentifiers. VendorID +
 * ProductID are NOT unique across models (many share a pair), so `name` is
 * the model key — see issue #308. */
export const OTDIdentifierSchema = v.strictObject({
  vendorID: v.nullable(v.number()),
  productID: v.nullable(v.number()),
});

/** Meaningful reference specs from an OTD config's Specifications block.
 * width/height are the digitizer active area in mm; maxX/maxY are raw
 * coordinate units; auxButtons is the express-key count (null when absent).
 * Driver-internal plumbing (report lengths, init strings) is not captured. */
export const OTDSpecsSchema = v.strictObject({
  widthMM: v.nullable(v.number()),
  heightMM: v.nullable(v.number()),
  maxX: v.nullable(v.number()),
  maxY: v.nullable(v.number()),
  penMaxPressure: v.nullable(v.number()),
  penButtons: v.nullable(v.number()),
  auxButtons: v.nullable(v.number()),
});

/** One OpenTabletDriver tablet config: the authoritative model `name` plus
 * its vendor, source file, physical/pen specs, and USB identifiers.
 * Harvested from the OTD repo by scripts/extract-otd-configs.mjs. */
export const OTDTabletSchema = v.strictObject({
  vendor: TrimmedString,
  file: TrimmedString,
  name: v.nullable(TrimmedString),
  specs: OTDSpecsSchema,
  identifiers: v.array(OTDIdentifierSchema),
});

/** The otd-tablets.json file: provenance (which OTD commit it was pulled
 * from) plus the harvested tablet list. */
export const OTDConfigFileSchema = v.strictObject({
  source: v.strictObject({
    repo: TrimmedString,
    ref: TrimmedString,
    commit: TrimmedString,
    commitDate: v.nullable(TrimmedString),
    configGlob: TrimmedString,
  }),
  tablets: v.array(OTDTabletSchema),
});

// --- OTD → entity audit overlay (data/otd/otd-entity-audit.json) ---

/** A curator's verdict on one OTD→entity correlation. "unreviewed" is the
 * default (absence from the overlay), so only these three are ever stored. */
export const OTDAuditStatusSchema = v.picklist(["approved", "rejected", "unclear"]);

/** Hand-curated overlay of OTD→entity correlations that need review. Keyed by
 * `"<otdFile>|<entityId>"` (e.g. `"Huion/Kamvas 16 (2021).json|huion.tablet.gs1562"`);
 * a missing key means the correlation is still unreviewed. The correlations
 * themselves are computed (src/lib/otd-entity-match.ts) — this stores only the
 * human verdict, so it survives data/matcher changes. */
export const OTDEntityAuditSchema = v.strictObject({
  audits: v.record(TrimmedString, OTDAuditStatusSchema),
});

// --- Defect kinds vocabulary (data/reference/defect-kinds.json) ---

export const DefectKindSchema = v.strictObject({
  Kind: TrimmedString,
  AppliesTo: v.array(v.picklist(["pen", "tablet"])),
  Description: TrimmedString,
});

export const DefectKindsFileSchema = v.strictObject({
  DefectKinds: v.array(DefectKindSchema),
});

// --- Pressure tiers (data/reference/pressure-tiers.json) ---
//
// The letter tiers for initial activation force (IAF) and maximum pressure
// (MAX). See docs/PRESSURE-TIERS.md.

/** `Min` is included in the tier, `Max` is not; `null` means no upper limit. */
export const PressureTierSchema = v.strictObject({
  Label: v.pipe(TrimmedString, v.nonEmpty()),
  Min: v.pipe(v.number(), v.minValue(0)),
  Max: v.nullable(v.number()),
});

/** One metric's tiers, listed from the lowest force up. Together they cover
 * every force from 0 with no gap or overlap, so each value has one tier. */
export const PressureTierScaleSchema = v.strictObject({
  Metric: v.picklist(["IAF", "MAX"]),
  Unit: v.literal("gf"),
  Tiers: v.pipe(
    v.array(PressureTierSchema),
    v.nonEmpty(),
    v.check((ts) => ts[0]?.Min === 0, "the first tier must start at 0"),
    v.check((ts) => ts.at(-1)?.Max === null, "the last tier must have no upper limit (Max: null)"),
    v.check(
      (ts) => ts.every((t, i) => i === 0 || t.Min === ts[i - 1].Max),
      "each tier must start where the previous one ends",
    ),
    v.check((ts) => ts.every((t) => t.Max === null || t.Max > t.Min), "Max must be greater than Min"),
    v.check((ts) => new Set(ts.map((t) => t.Label)).size === ts.length, "tier labels must be unique"),
  ),
});

export const PressureTiersFileSchema = v.strictObject({
  PressureTiers: v.pipe(
    v.array(PressureTierScaleSchema),
    v.check(
      (scales) => ["IAF", "MAX"].every((m) => scales.filter((s) => s.Metric === m).length === 1),
      "IAF and MAX must each appear exactly once",
    ),
  ),
});

// --- Version info (data/version.json) ---

export const VersionInfoSchema = v.strictObject({
  schemaVersion: v.number(),
  version: v.optional(TrimmedString),
  commit: v.optional(TrimmedString),
  shortCommit: v.optional(TrimmedString),
  commitDate: v.optional(TrimmedString),
  provenance: v.optional(v.strictObject({
    commit: TrimmedString,
    dirty: v.boolean(),
    dirtyPaths: v.optional(v.array(TrimmedString)),
  })),
  generatorVersion: v.optional(v.number()),
  verification: v.optional(v.strictObject({
    version: v.number(),
    covers: v.array(TrimmedString),
    bundleRootKeys: v.record(v.string(), TrimmedString),
  })),
  counts: v.strictObject({
    tablets: v.number(),
    pens: v.number(),
    penFamilies: v.number(),
    tabletFamilies: v.number(),
    drivers: v.number(),
    brands: v.number(),
    pressureResponse: v.number(),
  }),
  // Every data file that exists, as paths relative to data/ ("pens/WACOM-pens.json").
  // Lets a URL loader fetch only files that exist instead of probing every
  // brand, and treat a listed file that fails as an error (#346).
  files: v.optional(v.array(TrimmedString)),
  // Small build-time indexes that spare a URL consumer from downloading a
  // whole collection to compute one number. pressureSessionsByPen replaces
  // ~1.5 MB of pressure-response files for Pen.PressureSessionCount (#346).
  indexes: v.optional(
    v.strictObject({
      pressureSessionsByPen: v.record(v.string(), v.number()),
    }),
  ),
  // Verification metadata for consumers (RFC #45): which source snapshot
  // produced the generated bundles, and each bundle's hash. Together with
  // `commit` it lets anyone rebuild the bundles from that commit's source/
  // and compare. The digest algorithm is documented in lib/sources.ts.
  sourceDigest: v.optional(TrimmedString),
  bundles: v.optional(
    v.array(
      v.strictObject({
        path: TrimmedString,
        sha256: TrimmedString,
        count: v.number(),
      }),
    ),
  ),
  // Added by a consumer that builds the metadata into its own deploy (the
  // Explorer does), naming the exact code that shipped with this data.
  build: v.optional(
    v.strictObject({
      appCommit: TrimmedString,
      queritonCommit: TrimmedString,
      builtAt: TrimmedString,
    }),
  ),
});

// --- Inferred types ---

export type DriverSupportAssessment = v.InferOutput<typeof DriverSupportAssessmentSchema>;
export type TabletDriverSupport = v.InferOutput<typeof TabletDriverSupportSchema>;
export type Tablet = v.InferOutput<typeof TabletSchema>;
export type Link = v.InferOutput<typeof LinkSchema>;
export type LinkCheck = v.InferOutput<typeof LinkCheckSchema>;
export type LinkContentType = v.InferOutput<typeof LinkContentTypeSchema>;
export type Dimensions = v.InferOutput<typeof DimensionsSchema>;
export type ColorGamuts = v.InferOutput<typeof ColorGamutsSchema>;
export type Port = v.InferOutput<typeof PortSchema>;
export type Pen = v.InferOutput<typeof PenSchema>;
export type PenFamily = v.InferOutput<typeof PenFamilySchema>;
export type TabletFamily = v.InferOutput<typeof TabletFamilySchema>;
export type Driver = v.InferOutput<typeof DriverSchema>;
export type Brand = v.InferOutput<typeof BrandSchema>;
export type Software = v.InferOutput<typeof SoftwareSchema>;
export type SoftwareBasedOn = v.InferOutput<typeof SoftwareBasedOnSchema>;
export type SoftwareTarget = v.InferOutput<typeof SoftwareTargetSchema>;
export type PenCompatGrouped = v.InferOutput<typeof PenCompatGroupedSchema>;
export type PressureResponse = v.InferOutput<typeof PressureResponseSchema>;
export type PressureRange = v.InferOutput<typeof PressureRangeSchema>;
export type Rating = v.InferOutput<typeof RatingSchema>;
export type RecommendationNote = v.InferOutput<typeof RecommendationNoteSchema>;
export type RecommendationList = v.InferOutput<typeof RecommendationListSchema>;
export type Price = v.InferOutput<typeof PriceSchema>;
export type InventoryPen = v.InferOutput<typeof InventoryPenSchema>;
export type InventoryTablet = v.InferOutput<typeof InventoryTabletSchema>;
export type DefectKind = v.InferOutput<typeof DefectKindSchema>;
export type PressureTier = v.InferOutput<typeof PressureTierSchema>;
export type PressureTierScale = v.InferOutput<typeof PressureTierScaleSchema>;
export type WacomUpdateProduct = v.InferOutput<typeof WacomUpdateProductSchema>;
export type OTDTablet = v.InferOutput<typeof OTDTabletSchema>;
export type OTDConfigFile = v.InferOutput<typeof OTDConfigFileSchema>;
export type OTDAuditStatus = v.InferOutput<typeof OTDAuditStatusSchema>;
export type OTDEntityAudit = v.InferOutput<typeof OTDEntityAuditSchema>;
export type VersionInfo = v.InferOutput<typeof VersionInfoSchema>;

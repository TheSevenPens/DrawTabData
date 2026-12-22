import type { Tablet } from "../drawtab-loader.js";
import { PORT_TYPE_LABELS, type Port, type PortType } from "../schemas.js";
// Re-exported so package consumers (./entities/tablet) can label connectors.
export { PORT_TYPES, PORT_TYPE_LABELS } from "../schemas.js";
import { brandName } from "../drawtab-loader.js";
import type { FieldDisplayDef, Step } from "@thesevenpens/queriton";
import { aspectRatioCategory, ASPECT_RATIO_CATEGORIES } from "../aspect-ratio.js";
import { BRANDS } from "../loader-shared.js";
import { computedOf } from "../computed.js";
import { brandPrefixesName, tokenAppearsInName } from "./name-formatting.js";
import { ageInDays, ageInYears, formatAge, isUnreleased, releaseOrigin } from "./age-format.js";
import { tabletManufacturerProductLink, tabletManufacturerUserManual } from "./tablet-link-accessors.js";

function notApplicable(t: Tablet): boolean {
  return t.Model.Type === "PENTABLET";
}

function displayVal(t: Tablet, val: string | undefined): string {
  if (notApplicable(t)) return "-";
  return val ?? "";
}

/** Colour-gamut coverage, in a stable display order.
 *
 * `Display.ColorGamuts` is an object of optional percentages rather than a
 * string, which is why it had no field def and stayed invisible to anything
 * driven by them — including the Explorer's field-completion tables once those
 * stopped reading hand-maintained schema paths.
 *
 * Each key gets its own numeric field so coverage stays honest: of the 171
 * tablets with a Display block, 108 carry some gamut data, but SRGB is on 75
 * and DCIP3 on 15. A single combined row would average that away. The computed
 * `DisplayColorGamuts` summary below is the readable one-line form for detail
 * and comparison views. See DrawTabData#40. */
const COLOR_GAMUT_ORDER = [
  ["SRGB", "sRGB"],
  ["ADOBERGB", "Adobe RGB"],
  ["DCIP3", "DCI-P3"],
  ["DISPLAYP3", "Display P3"],
  ["NTSC", "NTSC"],
  ["REC709", "Rec. 709"],
] as const;

type ColorGamutKey = (typeof COLOR_GAMUT_ORDER)[number][0];

function gamutVal(t: Tablet, key: ColorGamutKey): string {
  const v = t.Display?.ColorGamuts?.[key];
  return displayVal(t, v == null ? undefined : String(v));
}

/** Gamut area relative to the standard (Display.ColorGamutAreas), which can exceed 100%. */
function gamutAreaVal(t: Tablet, key: ColorGamutKey): string {
  const v = t.Display?.ColorGamutAreas?.[key];
  return displayVal(t, v == null ? undefined : String(v));
}

/** True when the tablet's Model.Id should be suppressed from formatted
 * names like "Brand Name (Id)". This is the case when:
 *   - the Id is already present in the Name (full string or whole token)
 *     — e.g. "Wacom Cintiq 22 (DTK-2200)" vs Id "DTK-2200"
 *   - the brand is APPLE — Apple iPad ids like "iPad-Pro-12.9-Gen1" only
 *     restate the Name in a less-readable form
 * See also `penIdRedundantInName`. */
export function tabletIdRedundantInName(tablet: { Model: { Brand?: string; Name: string; Id: string } }): boolean {
  if (tablet.Model.Brand === 'APPLE') return true;
  return tokenAppearsInName(tablet.Model.Name ?? '', tablet.Model.Id ?? '');
}

/** True when the tablet's Model.Name already starts with the brand
 * display name (case-insensitive). Used to suppress a redundant brand
 * prefix when formatting full names like "Wacom Wacom One 2023 S". */
export function tabletBrandRedundantInName(tablet: { Model: { Brand: string; Name: string } }): boolean {
  return brandPrefixesName(brandName(tablet.Model.Brand) ?? '', tablet.Model.Name ?? '');
}

/** "Brand Name (Id)" with the brand prefix and/or "(Id)" suffix dropped
 * when redundant. */
export function tabletFullName(tablet: Tablet): string {
  const brand = brandName(tablet.Model.Brand);
  const namePart = tabletBrandRedundantInName(tablet)
    ? tablet.Model.Name
    : `${brand} ${tablet.Model.Name}`;
  return tabletIdRedundantInName(tablet) ? namePart : `${namePart} (${tablet.Model.Id})`;
}

/** "Brand Name" with the brand prefix dropped when redundant. */
export function tabletBrandAndName(tablet: Tablet): string {
  return tabletBrandRedundantInName(tablet)
    ? tablet.Model.Name
    : `${brandName(tablet.Model.Brand)} ${tablet.Model.Name}`;
}

/** "Name (Id)" with the "(Id)" suffix dropped when redundant. No brand. */
export function tabletNameAndId(tablet: Tablet): string {
  return tabletIdRedundantInName(tablet)
    ? tablet.Model.Name
    : `${tablet.Model.Name} (${tablet.Model.Id})`;
}

/** "USB-C" or "USB-C (Thunderbolt 4)" for one connector. */
export function formatConnector(port: PortType | Port): string {
  if (typeof port === "string") return PORT_TYPE_LABELS[port];
  const label = PORT_TYPE_LABELS[port.Type];
  return port.Detail ? `${label} (${port.Detail})` : label;
}

/** One label per connector joined with ", " — "USB-C, USB-C, HDMI".
 * An empty list is an explicit "None"; an absent one is unknown (""). */
export function formatConnectors(ports: readonly (PortType | Port)[] | undefined): string {
  if (ports === undefined) return "";
  if (ports.length === 0) return "None";
  return ports.map(formatConnector).join(", ");
}

/** Display name of the OtherInputs group. A placeholder under discussion in
 * DrawTabData #48 — rename it here, not at call sites. */
export const OTHER_INPUTS_GROUP = "Other Inputs";

export const TABLET_FIELD_GROUPS = ["Model", "Active Area", "Digitizer", "Display", "Physical", OTHER_INPUTS_GROUP, "Connectivity", "Power", "Standalone"];

export const TABLET_FIELDS: FieldDisplayDef<Tablet>[] = [
  // Model
  { key: "EntityId", label: "Entity ID", getValue: (t) => t.Meta.EntityId, type: "string", group: "Model" },
  { key: "FullName", label: "Full Name", getValue: (t) => tabletFullName(t), type: "string", group: "Model", computed: true },
  { key: "NameAndModelId", label: "Name and Model ID", getValue: (t) => tabletNameAndId(t), type: "string", group: "Model", computed: true },
  { key: "Brand", label: "Brand", getValue: (t) => t.Model.Brand, getDisplayValue: (t) => brandName(t.Model.Brand), getHref: (t) => `/brands/${t.Model.Brand}`, type: "enum", enumValues: [...BRANDS], group: "Model" },
  { key: "ModelId", label: "Model ID", getValue: (t) => t.Model.Id, type: "string", group: "Model" },
  { key: "ModelName", label: "Name", getValue: (t) => t.Model.Name, type: "string", group: "Model" },
  { key: "AlternateNames", label: "Alternate Names", getValue: (t) => (t.Model.AlternateNames ?? []).join(", "), type: "string", group: "Model" },
  { key: "LinkCount", label: "Links", getValue: (t) => { const n = (t.Model.Links ?? []).length; return n ? String(n) : ""; }, type: "number", group: "Model" },
  { key: "ModelType", label: "Type", getValue: (t) => t.Model.Type, type: "enum", enumValues: ["PENTABLET", "PENDISPLAY", "STANDALONE"], group: "Model" },
  { key: "ModelReleaseYear", label: "Year", getValue: (t) => t.Model.ReleaseYear, type: "number", group: "Model" },
  { key: "ReleaseDate", label: "Release Date", getValue: (t) => t.Model.ReleaseDate ?? "", type: "string", group: "Model" },
  {
    // getValue stays whole years (numeric — that's what sorts and filters
    // see); getDisplayValue shows the same "nice" span as Driver.Age — exact
    // when a month-precision ReleaseDate exists, else whole years so year-only
    // tablets don't imply false month precision.
    //
    // Both read the same origin date. They used to differ: getValue counted
    // calendar years off ReleaseYear while getDisplayValue measured from
    // ReleaseDate, so a record whose two dates disagree (CT-0405-U: ReleaseYear
    // 2004, ReleaseDate 1997-11-01) displayed "28 years 9 months" but sorted
    // as 22.
    key: "Age", label: "Age", computed: true, type: "number", group: "Model",
    getValue: (t) => {
      if (isUnreleased(t.Model.ReleaseDate, t.Model.ReleaseYear)) return "";
      const days = ageInDays(releaseOrigin(t.Model.ReleaseDate, t.Model.ReleaseYear));
      return days === null ? "" : String(ageInYears(days));
    },
    getDisplayValue: (t) => {
      const rd = t.Model.ReleaseDate;
      // Announced or up for pre-order but not shipped yet. Without this,
      // formatAge folds the negative span into "today", which reads as
      // "released today" — the opposite of the truth.
      if (isUnreleased(rd, t.Model.ReleaseYear)) return "not yet released";
      if (rd && /^\d{4}-\d{2}/.test(rd)) {
        const days = ageInDays(rd);
        if (days !== null) return formatAge(days);
      }
      const year = parseInt(rd || t.Model.ReleaseYear, 10);
      if (isNaN(year)) return "";
      const years = new Date().getFullYear() - year;
      return years <= 0 ? "this year" : `${years} year${years === 1 ? "" : "s"}`;
    },
  },
  {
    // Measures from ReleaseDate when there is one — ReleaseYear alone pins
    // Jan 1, which overstated every mid-year release by up to a year (and
    // put a positive age on an unshipped product). Empty when unreleased.
    key: "AgeInDays", label: "Age (days)", computed: true, type: "number", group: "Model",
    getValue: (t) => {
      const days = ageInDays(releaseOrigin(t.Model.ReleaseDate, t.Model.ReleaseYear));
      return days === null || days < 0 ? "" : String(days);
    },
  },
  { key: "ModelAudience", label: "Audience", getValue: (t) => t.Model.Audience ?? "", type: "enum", enumValues: ["Consumer", "Enthusiast", "Professional"], group: "Model" },
  { key: "ModelFamily", label: "Family", getValue: (t) => t.Model.Family ?? "", type: "string", group: "Model" },
  { key: "ModelStatus", label: "Status", getValue: (t) => t.Model.Status ?? "", type: "enum", enumValues: ["ACTIVE", "AVAILABLE", "DISCONTINUED"], group: "Model" },
  { key: "FirstSupportedWindowsDriver", label: "First Windows Driver", getValue: (t) => t.Model.FirstSupportedWindowsDriver ?? "", type: "string", group: "Model" },
  { key: "FirstSupportedMacOSDriver", label: "First macOS Driver", getValue: (t) => t.Model.FirstSupportedMacOSDriver ?? "", type: "string", group: "Model" },
  { key: "LastSupportedWindowsDriver", label: "Last Windows Driver", getValue: (t) => t.Model.LastSupportedWindowsDriver ?? "", type: "string", group: "Model" },
  { key: "LastSupportedMacOSDriver", label: "Last macOS Driver", getValue: (t) => t.Model.LastSupportedMacOSDriver ?? "", type: "string", group: "Model" },
  { key: "ModelIncludedPen", label: "Included Pen", getValue: (t) => (t.Model.IncludedPen ?? []).join(", "), type: "string", group: "Model" },
  { key: "IncludedInBox", label: "Included in Box", getValue: (t) => (t.Model.IncludedInBox ?? []).join(", "), type: "string", group: "Model" },
  { key: "ModelProductLink", label: "Product Link", getValue: (t) => tabletManufacturerProductLink(t), type: "string", group: "Model" },
  { key: "ModelUserManual", label: "User Manual", getValue: (t) => tabletManufacturerUserManual(t), type: "string", group: "Model" },
  // Free-form prose (often markdown). `multiline` moves it out of the spec
  // grid into a full-width preformatted block — see FieldDisplayDef.
  { key: "ModelNotes", label: "Notes", getValue: (t) => t.Model.Notes ?? "", type: "string", group: "Model", multiline: true },
  {
    key: "UnitsInInventory", label: "Units in Inventory",
    computed: true, type: "number", group: "Model",
    // Computed by the DrawTabDataSet while loading Tablets (#346).
    getValue: (t) => String(computedOf(t).UnitsInInventory ?? 0),
  },
  // Seven Pens' current rating and the newest U.S. store price, computed
  // from data/recommendations and data/prices while loading (#346).
  { key: "Rating", label: "Seven Pens Rating", computed: true, type: "enum", enumValues: ["EXCELLENT", "VERY GOOD", "GOOD", "OK", "AVOID"], group: "Model", getValue: (t) => computedOf(t).Rating ?? "" },
  { key: "PriceUSD", label: "Price (USD)", computed: true, type: "number", unit: "USD", group: "Model", getValue: (t) => computedOf(t).PriceUSD ?? "" },
  { key: "PriceUSDDate", label: "Price Date", computed: true, type: "string", group: "Model", getValue: (t) => computedOf(t).PriceUSDDate ?? "" },
  // Digitizer
  { key: "DigitizerType", label: "Digitizer Type", getValue: (t) => t.Digitizer?.Type ?? "", type: "enum", enumValues: ["PASSIVE_EMR", "ACTIVE_EMR"], group: "Digitizer" },
  { key: "DigitizerPressureLevels", label: "Pressure Levels", getValue: (t) => t.Digitizer?.PressureLevels ?? "", type: "number", group: "Digitizer" },
  { key: "DigitizerReportRate", label: "Report Rate (Hz)", getValue: (t) => t.Digitizer?.ReportRate ?? "", type: "number", group: "Digitizer" },
  { key: "DigitizerReportRateBluetooth", label: "Report Rate, Bluetooth (Hz)", getValue: (t) => t.Digitizer?.ReportRateBluetooth ?? "", type: "number", group: "Digitizer" },
  { key: "DigitizerDensity", label: "Density (LPmm)", getValue: (t) => t.Digitizer?.Density ?? "", type: "number", group: "Digitizer", unit: "LPmm" },
  { key: "DigitizerTilt", label: "Tilt (degrees)", getValue: (t) => t.Digitizer?.Tilt ?? "", type: "number", group: "Digitizer" },
  { key: "DigitizerAccuracyCenter", label: "Accuracy Center (mm)", getValue: (t) => t.Digitizer?.AccuracyCenter ?? "", type: "number", group: "Digitizer", unit: "mm" },
  { key: "DigitizerAccuracyCorner", label: "Accuracy Corner (mm)", getValue: (t) => t.Digitizer?.AccuracyCorner ?? "", type: "number", group: "Digitizer", unit: "mm" },
  { key: "DigitizerMaxHover", label: "Max Hover (mm)", getValue: (t) => t.Digitizer?.MaxHover ?? "", type: "number", group: "Digitizer", unit: "mm" },
  { key: "DigitizerMaxHoverMin", label: "Max Hover, Low End (mm)", getValue: (t) => t.Digitizer?.MaxHoverMin ?? "", type: "number", group: "Digitizer", unit: "mm" },
  {
    key: "DigitizerDimensions", label: "Dimensions (mm)", group: "Active Area", unit: "mm",
    getValue: (t) => { const d = t.Digitizer?.Dimensions; return d ? `${d.Width} x ${d.Height}` : ""; },
    type: "string",
  },
  {
    key: "DigitizerAspectRatio", label: "Aspect Ratio", group: "Active Area", computed: true, type: "number",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      return (d.Width / d.Height).toFixed(3);
    },
  },
  {
    key: "DigitizerAspectRatioFraction", label: "Aspect Ratio (fraction)", group: "Active Area", computed: true, type: "string",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      const h = 16 / (d.Width / d.Height);
      const rounded = Math.round(h);
      const hStr = Math.abs(h - rounded) < 0.01 ? String(rounded) : h.toFixed(2);
      return `16:${hStr}`;
    },
  },
  {
    key: "DigitizerAspectRatioCategory", label: "Aspect Ratio Category", group: "Active Area", computed: true, type: "enum",
    enumValues: [...ASPECT_RATIO_CATEGORIES],
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      return aspectRatioCategory(d?.Width, d?.Height) ?? "";
    },
  },
  {
    key: "DigitizerSizeCategory", label: "Size Category", group: "Active Area", computed: true, type: "string",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      const diagMm = Math.sqrt(d.Width * d.Width + d.Height * d.Height);
      const diagIn = diagMm * 0.03937;
      if (t.Model.Type === "PENTABLET") {
        if (diagIn >= 2 && diagIn < 6) return "Tiny";
        if (diagIn >= 6 && diagIn < 10) return "Small";
        if (diagIn >= 10 && diagIn < 14) return "Medium";
        if (diagIn >= 14 && diagIn < 20) return "Large";
        if (diagIn >= 20 && diagIn <= 29) return "Extra Large";
      } else if (t.Model.Type === "PENDISPLAY") {
        if (diagIn >= 11 && diagIn < 15) return "Small";
        if (diagIn >= 15 && diagIn < 20) return "Medium";
        if (diagIn >= 20 && diagIn < 30) return "Large";
        if (diagIn >= 30 && diagIn <= 34) return "Extra Large";
      } else if (t.Model.Type === "STANDALONE") {
        if (diagIn >= 11 && diagIn < 15) return "Small";
        if (diagIn >= 15 && diagIn < 20) return "Medium";
        if (diagIn >= 20 && diagIn < 30) return "Large";
        if (diagIn >= 30 && diagIn <= 34) return "Extra Large";
      }
      return "Other";
    },
  },
  {
    key: "DigitizerDiagonal", label: "Diagonal (mm)", group: "Active Area", computed: true, type: "number", unit: "mm",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      return Math.sqrt(d.Width * d.Width + d.Height * d.Height).toFixed(1);
    },
  },
  {
    key: "DigitizerActiveAreaMm2", label: "Active Area (mm²)", group: "Active Area", computed: true, type: "number", unit: "mm²",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      return String(Math.round(d.Width * d.Height));
    },
  },
  {
    key: "DigitizerActiveAreaCm2", label: "Active Area (cm²)", group: "Active Area", computed: true, type: "number", unit: "cm²",
    getValue: (t) => {
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      return ((d.Width * d.Height) / 100).toFixed(1);
    },
  },
  {
    key: "ForceProportionsLoss16x9", label: "Force Prop. Loss 16:9 (%)", group: "Active Area", computed: true, type: "number",
    getValue: (t) => {
      if (t.Model.Type !== "PENTABLET") return "";
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      const w = d.Width, h = d.Height;
      const targetRatio = 16 / 9;
      const currentRatio = w / h;
      let newW = w, newH = h;
      if (currentRatio > targetRatio) {
        newW = h * targetRatio;
      } else {
        newH = w / targetRatio;
      }
      const originalArea = w * h;
      const newArea = newW * newH;
      const loss = ((originalArea - newArea) / originalArea) * 100;
      return loss < 0.05 ? "0" : loss.toFixed(1);
    },
  },
  {
    key: "ForceProportionsLoss16x10", label: "Force Prop. Loss 16:10 (%)", group: "Active Area", computed: true, type: "number",
    getValue: (t) => {
      if (t.Model.Type !== "PENTABLET") return "";
      const d = t.Digitizer?.Dimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      const w = d.Width, h = d.Height;
      const targetRatio = 16 / 10;
      const currentRatio = w / h;
      let newW = w, newH = h;
      if (currentRatio > targetRatio) {
        newW = h * targetRatio;
      } else {
        newH = w / targetRatio;
      }
      const originalArea = w * h;
      const newArea = newW * newH;
      const loss = ((originalArea - newArea) / originalArea) * 100;
      return loss < 0.05 ? "0" : loss.toFixed(1);
    },
  },
  // Display
  { key: "DisplayPanelTech", label: "Panel Tech", getValue: (t) => displayVal(t, t.Display?.PanelTech), type: "enum", enumValues: ["IPS", "TFT", "AHVA", "OLED", "H-IPS", "MVA"], group: "Display" },
  { key: "DisplayBrightness", label: "Brightness (cd/m²)", getValue: (t) => displayVal(t, t.Display?.Brightness), type: "number", group: "Display" },
  { key: "DisplayBrightnessPeak", label: "Peak Brightness (cd/m²)", getValue: (t) => displayVal(t, t.Display?.BrightnessPeak), type: "number", group: "Display" },
  { key: "DisplayContrast", label: "Contrast", getValue: (t) => displayVal(t, t.Display?.Contrast), type: "number", group: "Display" },
  { key: "DisplayColorBitDepth", label: "Bit Depth", getValue: (t) => displayVal(t, t.Display?.ColorBitDepth), type: "number", group: "Display" },
  { key: "DisplayColorBitDepthFRC", label: "Bit Depth with FRC", getValue: (t) => displayVal(t, t.Display?.ColorBitDepthFRC), type: "number", group: "Display" },
  { key: "DisplayGamutSRGB", label: "sRGB (%)", getValue: (t) => gamutVal(t, "SRGB"), type: "number", group: "Display" },
  { key: "DisplayGamutAdobeRGB", label: "Adobe RGB (%)", getValue: (t) => gamutVal(t, "ADOBERGB"), type: "number", group: "Display" },
  { key: "DisplayGamutDCIP3", label: "DCI-P3 (%)", getValue: (t) => gamutVal(t, "DCIP3"), type: "number", group: "Display" },
  { key: "DisplayGamutDisplayP3", label: "Display P3 (%)", getValue: (t) => gamutVal(t, "DISPLAYP3"), type: "number", group: "Display" },
  { key: "DisplayGamutNTSC", label: "NTSC (%)", getValue: (t) => gamutVal(t, "NTSC"), type: "number", group: "Display" },
  { key: "DisplayGamutRec709", label: "Rec. 709 (%)", getValue: (t) => gamutVal(t, "REC709"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaSRGB", label: "sRGB Area (%)", getValue: (t) => gamutAreaVal(t, "SRGB"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaAdobeRGB", label: "Adobe RGB Area (%)", getValue: (t) => gamutAreaVal(t, "ADOBERGB"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaDCIP3", label: "DCI-P3 Area (%)", getValue: (t) => gamutAreaVal(t, "DCIP3"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaDisplayP3", label: "Display P3 Area (%)", getValue: (t) => gamutAreaVal(t, "DISPLAYP3"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaNTSC", label: "NTSC Area (%)", getValue: (t) => gamutAreaVal(t, "NTSC"), type: "number", group: "Display" },
  { key: "DisplayGamutAreaRec709", label: "Rec. 709 Area (%)", getValue: (t) => gamutAreaVal(t, "REC709"), type: "number", group: "Display" },
  {
    key: "DisplayColorGamuts", label: "Color Gamuts", group: "Display", computed: true, type: "string",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const g = t.Display?.ColorGamuts;
      if (!g) return "";
      return COLOR_GAMUT_ORDER.filter(([k]) => g[k] != null)
        .map(([k, label]) => `${label} ${g[k]}%`)
        .join(" · ");
    },
  },
  {
    key: "DisplayColorGamutAreas", label: "Color Gamut Areas", group: "Display", computed: true, type: "string",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const g = t.Display?.ColorGamutAreas;
      if (!g) return "";
      return COLOR_GAMUT_ORDER.filter(([k]) => g[k] != null)
        .map(([k, label]) => `${label} ${g[k]}%`)
        .join(" · ");
    },
  },
  { key: "DisplayLamination", label: "Lamination", getValue: (t) => displayVal(t, t.Display?.Lamination), type: "enum", enumValues: ["YES", "NO"], group: "Display" },
  { key: "DisplayAntiGlare", label: "Anti-Glare", getValue: (t) => displayVal(t, t.Display?.AntiGlare), type: "enum", enumValues: ["AGFILM", "ETCHEDGLASS", "FILM"], group: "Display" },
  { key: "DisplayAntiFingerprint", label: "Anti-Fingerprint", getValue: (t) => displayVal(t, t.Display?.AntiFingerprint), type: "enum", enumValues: ["YES", "NO"], group: "Display" },
  { key: "DisplayAntiReflection", label: "Anti-Reflection", getValue: (t) => displayVal(t, t.Display?.AntiReflection), type: "enum", enumValues: ["YES", "NO"], group: "Display" },
  { key: "DisplayResponseTime", label: "Response Time (ms)", getValue: (t) => displayVal(t, t.Display?.ResponseTime), type: "number", group: "Display" },
  { key: "DisplayRefreshRate", label: "Refresh Rate (Hz)", getValue: (t) => displayVal(t, t.Display?.RefreshRate), type: "number", group: "Display" },
  {
    key: "DisplayPixelDimensions", label: "Pixel Dimensions", group: "Display",
    getValue: (t) => { if (notApplicable(t)) return "-"; const d = t.Display?.PixelDimensions; return d ? `${d.Width} x ${d.Height}` : ""; },
    type: "string",
  },
  {
    key: "DisplayPixelCount", label: "Pixel Count", group: "Display", computed: true, type: "number", unit: "px",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const d = t.Display?.PixelDimensions;
      if (!d || d.Width == null || d.Height == null) return "";
      return String(d.Width * d.Height);
    },
  },
  {
    key: "DisplayDiagonal", label: "Diagonal (mm)", group: "Display", computed: true, type: "number", unit: "mm",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const res = t.Display?.PixelDimensions;
      const dim = t.Digitizer?.Dimensions;
      if (!res || !dim || !dim.Width || !dim.Height) return "";
      return Math.sqrt(dim.Width * dim.Width + dim.Height * dim.Height).toFixed(1);
    },
  },
  {
    key: "DisplayDensity", label: "Density (px/mm)", group: "Display", computed: true, type: "number", unit: "px/mm",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const res = t.Display?.PixelDimensions;
      const dim = t.Digitizer?.Dimensions;
      if (!res || !dim || !res.Width || !dim.Width) return "";
      return (res.Width / dim.Width).toFixed(2);
    },
  },
  {
    key: "DisplayPixelDimensionsCategory", label: "Resolution Category", group: "Display", computed: true, type: "string",
    getValue: (t) => {
      if (notApplicable(t)) return "-";
      const d = t.Display?.PixelDimensions;
      if (!d || !d.Width || !d.Height) return "";
      const w = d.Width, h = d.Height;
      if (w === 1920 && h === 1080) return "Full HD";
      if ((w === 2560 && h === 1440) || (w === 2560 && h === 1600)) return "2.5K";
      if (w === 2880 && h === 1800) return "3K";
      if (w === 3840 && h === 2160) return "4K";
      return "Other";
    },
  },
  // Physical
  { key: "PhysicalWeight", label: "Weight (g)", getValue: (t) => t.Physical?.Weight ?? "", type: "number", group: "Physical", unit: "g" },
  {
    key: "PhysicalDimensions", label: "Dimensions (mm)", group: "Physical", unit: "mm",
    getValue: (t) => {
      const d = t.Physical?.Dimensions;
      if (!d) return "";
      const depth = d.DepthMin != null && d.Depth != null ? `${d.DepthMin}-${d.Depth}` : d.Depth;
      return depth ? `${d.Width} x ${d.Height} x ${depth}` : `${d.Width} x ${d.Height}`;
    },
    type: "string",
  },
  { key: "PhysicalVesaMount", label: "VESA Mount", getValue: (t) => t.Physical?.VesaMount ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Physical" },
  { key: "PhysicalVesaPattern", label: "VESA Pattern", getValue: (t) => (t.Physical?.VesaPattern ?? []).join(", "), type: "string", group: "Physical" },
  { key: "PhysicalLegs", label: "Legs", getValue: (t) => t.Physical?.Legs ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Physical" },
  { key: "PhysicalIncludedStand", label: "Included Stand", getValue: (t) => t.Physical?.IncludedStand ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Physical" },
  // Other inputs — every tablet type (JSON group OtherInputs)
  { key: "OtherInputsButtons", label: "Buttons", getValue: (t) => t.OtherInputs?.Buttons ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsDials", label: "Dials", getValue: (t) => t.OtherInputs?.Dials ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsMultimediaKeys", label: "Multimedia Keys", getValue: (t) => t.OtherInputs?.MultimediaKeys ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsScrollers", label: "Scrollers", getValue: (t) => t.OtherInputs?.Scrollers ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsSwitcherKeys", label: "Switcher Keys", getValue: (t) => t.OtherInputs?.SwitcherKeys ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsTouchRings", label: "Touch Rings", getValue: (t) => t.OtherInputs?.TouchRings ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsTouchStrips", label: "Touch Strips", getValue: (t) => t.OtherInputs?.TouchStrips ?? "", type: "number", group: OTHER_INPUTS_GROUP },
  { key: "OtherInputsTouch", label: "Touch", getValue: (t) => t.OtherInputs?.Touch ?? "", type: "enum", enumValues: ["YES", "NO"], group: OTHER_INPUTS_GROUP },
  // Connectivity — every tablet type
  { key: "ConnectivityPorts", label: "Ports", getValue: (t) => formatConnectors(t.Connectivity?.Ports), type: "string", group: "Connectivity" },
  { key: "ConnectivityAttachedCable", label: "Attached Cable", getValue: (t) => formatConnectors(t.Connectivity?.AttachedCable), type: "string", group: "Connectivity" },
  { key: "ConnectivityBluetooth", label: "Bluetooth", getValue: (t) => t.Connectivity?.Bluetooth ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Connectivity" },
  { key: "ConnectivityBluetoothVersion", label: "Bluetooth Version", getValue: (t) => t.Connectivity?.BluetoothVersion ?? "", type: "string", group: "Connectivity" },
  { key: "ConnectivityWifi", label: "Wi-Fi", getValue: (t) => t.Connectivity?.Wifi ?? "", type: "string", group: "Connectivity" },
  { key: "PowerInputVoltage", label: "Input Voltage (V)", getValue: (t) => t.Power?.InputVoltage ?? "", type: "number", group: "Power", unit: "V" },
  { key: "PowerInputCurrent", label: "Input Current (A)", getValue: (t) => t.Power?.InputCurrent ?? "", type: "number", group: "Power", unit: "A" },
  { key: "PowerInputWatts", label: "Input Power (W)", getValue: (t) => t.Power?.InputWatts ?? "", type: "number", group: "Power", unit: "W" },
  { key: "PowerInputSource", label: "Input Source", getValue: (t) => t.Power?.InputSource ?? "", type: "enum", enumValues: ["ADAPTER", "USB_PD", "USB"], group: "Power" },
  { key: "PowerAltInputVoltage", label: "Alt Input Voltage (V)", getValue: (t) => t.Power?.AltInputVoltage ?? "", type: "number", group: "Power", unit: "V" },
  { key: "PowerAltInputCurrent", label: "Alt Input Current (A)", getValue: (t) => t.Power?.AltInputCurrent ?? "", type: "number", group: "Power", unit: "A" },
  { key: "PowerAltInputSource", label: "Alt Input Source", getValue: (t) => t.Power?.AltInputSource ?? "", type: "enum", enumValues: ["ADAPTER", "USB_PD", "USB"], group: "Power" },
  { key: "PowerConsumptionWatts", label: "Power Consumption (W)", getValue: (t) => t.Power?.ConsumptionWatts ?? "", type: "number", group: "Power", unit: "W" },
  { key: "PowerConsumptionMaxWatts", label: "Max Power Consumption (W)", getValue: (t) => t.Power?.ConsumptionMaxWatts ?? "", type: "number", group: "Power", unit: "W" },
  { key: "PowerStandbyWatts", label: "Standby Power (W)", getValue: (t) => t.Power?.StandbyWatts ?? "", type: "number", group: "Power", unit: "W" },
  { key: "PowerAdapterWatts", label: "Power Adapter (W)", getValue: (t) => t.Power?.AdapterWatts ?? "", type: "number", group: "Power", unit: "W" },
  { key: "PowerOutputWatts", label: "Power Output (W)", getValue: (t) => t.Power?.OutputWatts ?? "", type: "number", group: "Power", unit: "W" },
  // Standalone — Compute
  { key: "ComputeOS", label: "OS", getValue: (t) => t.Standalone?.OS ?? "", type: "string", group: "Standalone" },
  { key: "ComputeProcessor", label: "Processor", getValue: (t) => t.Standalone?.Processor ?? "", type: "string", group: "Standalone" },
  { key: "ComputeGPU", label: "GPU", getValue: (t) => t.Standalone?.GPU ?? "", type: "string", group: "Standalone" },
  { key: "ComputeRAM", label: "RAM (GB)", getValue: (t) => t.Standalone?.RAM ?? "", type: "number", group: "Standalone" },
  { key: "ComputeStorage", label: "Storage (GB)", getValue: (t) => t.Standalone?.Storage ?? "", type: "number", group: "Standalone" },
  { key: "ComputeExpandableStorage", label: "Expandable Storage", getValue: (t) => t.Standalone?.ExpandableStorage ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Standalone" },
  { key: "ComputeMemoryCardSlot", label: "Memory Card Slot", getValue: (t) => t.Standalone?.MemoryCardSlot ?? "", type: "string", group: "Standalone" },
  // Standalone — Battery
  { key: "BatteryCapacity", label: "Capacity (mAh)", getValue: (t) => t.Standalone?.BatteryCapacity ?? "", type: "number", group: "Standalone" },
  { key: "BatteryLife", label: "Battery Life (hrs)", getValue: (t) => t.Standalone?.BatteryLife ?? "", type: "number", group: "Standalone" },
  { key: "BatteryChargingWatts", label: "Charging (W)", getValue: (t) => t.Standalone?.BatteryChargingWatts ?? "", type: "number", group: "Standalone" },
  // Standalone — Hardware
  { key: "HardwareSpeakers", label: "Speakers", getValue: (t) => t.Standalone?.Speakers ?? "", type: "enum", enumValues: ["YES", "NO"], group: "Standalone" },
  { key: "HardwareFrontCamera", label: "Front Camera (MP)", getValue: (t) => t.Standalone?.FrontCamera ?? "", type: "number", group: "Standalone" },
  { key: "HardwareRearCamera", label: "Rear Camera (MP)", getValue: (t) => t.Standalone?.RearCamera ?? "", type: "number", group: "Standalone" },
];

export const TABLET_DEFAULT_COLUMNS = [
  "EntityId", "Brand", "ModelName", "ModelType", "ModelReleaseYear", "Age",
  "DigitizerPressureLevels", "DigitizerTilt", "DigitizerDimensions",
  "DisplayPixelDimensions", "PhysicalWeight", "ModelStatus", "UnitsInInventory",
];

export const TABLET_DEFAULT_VIEW: Step[] = [
  {
    kind: "select",
    fields: [
      "Brand", "ModelName", "ModelId", "AlternateNames", "ModelType", "ModelReleaseYear",
      "DigitizerDiagonal", "ModelIncludedPen", "UnitsInInventory",
    ],
  },
  { kind: "sort", field: "Brand", direction: "asc" },
];

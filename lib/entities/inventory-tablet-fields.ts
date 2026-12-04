import type { FieldDisplayDef, Step } from "@thesevenpens/queriton";
import type { Tablet } from "../drawtab-loader.js";
import { computedOf, type ComputedValues } from "../computed.js";
import { ageInDays, releaseOrigin } from "./age-format.js";
import { TABLET_FIELDS } from "./tablet-fields.js";

export interface InventoryTablet {
  TabletEntityId: string;
  Brand: string;
  ModelId: string;
  ModelName: string;
  TabletType: string;
  InventoryId: string;
  /** Manufacturer serial for this physical unit; absent when not recorded. */
  SerialNumber?: string;
  Vendor: string;
  OrderDate: string;
  Notes: string;
  Tags: string[];
  Defects?: Array<{ Kind: string; Notes: string }>;
  _id: string;
  _CreateDate: string;
  _ModifiedDate: string;
}

const tabletSizeCategory = TABLET_FIELDS.find((f) => f.key === "DigitizerSizeCategory")!.getValue;

/**
 * What a unit borrows from its tablet model (attached by DrawTabDataSet when
 * InventoryTablets load): the model's size category, computed exactly as the
 * tablets list computes it, and its release origin for AgeInDays.
 */
export function inventoryModelValues(t: Tablet): ComputedValues {
  return {
    SizeCategory: String(tabletSizeCategory(t) ?? ""),
    ModelReleaseOrigin: releaseOrigin(t.Model.ReleaseDate, t.Model.ReleaseYear),
  };
}

export const INVENTORY_TABLET_FIELD_GROUPS = ["Tablet", "Acquisition"];

export const INVENTORY_TABLET_FIELDS: FieldDisplayDef<InventoryTablet>[] = [
  { key: "InventoryId", label: "Inventory ID", getValue: (t) => t.InventoryId, type: "string", group: "Tablet" },
  { key: "SerialNumber", label: "Serial Number", getValue: (t) => t.SerialNumber ?? "", type: "string", group: "Tablet" },
  { key: "TabletEntityId", label: "Tablet", getValue: (t) => t.TabletEntityId, type: "string", group: "Tablet" },
  { key: "Brand", label: "Brand", getValue: (t) => t.Brand, type: "string", group: "Tablet" },
  { key: "ModelId", label: "Model ID", getValue: (t) => t.ModelId, type: "string", group: "Tablet" },
  { key: "ModelName", label: "Name", getValue: (t) => t.ModelName, type: "string", group: "Tablet" },
  { key: "TabletType", label: "Type", getValue: (t) => t.TabletType, type: "enum", enumValues: ["PENTABLET", "PENDISPLAY", "STANDALONE"], group: "Tablet" },
  // Same keys as the tablet fields they mirror, so a filter reads the same on
  // both lists. Empty for a unit whose model isn't in the tablet data.
  { key: "DigitizerSizeCategory", label: "Size Category", computed: true, getValue: (t) => computedOf(t).SizeCategory ?? "", type: "string", group: "Tablet" },
  {
    key: "AgeInDays", label: "Model Age (days)", computed: true, type: "number", group: "Tablet",
    getValue: (t) => {
      const days = ageInDays(computedOf(t).ModelReleaseOrigin);
      return days === null || days < 0 ? "" : String(days);
    },
  },
  { key: "Notes", label: "Notes", getValue: (t) => t.Notes, type: "string", group: "Tablet" },
  { key: "IsDefective", label: "Defective", getValue: (t) => (t.Defects?.length ?? 0) > 0 ? "YES" : "NO", type: "enum", enumValues: ["YES", "NO"], group: "Tablet" },
  { key: "DefectKinds", label: "Defect Kinds", getValue: (t) => (t.Defects ?? []).map(d => d.Kind).join(", "), type: "string", group: "Tablet" },
  // Acquisition
  { key: "Vendor", label: "Vendor", getValue: (t) => t.Vendor, type: "string", group: "Acquisition" },
  { key: "OrderDate", label: "Order Date", getValue: (t) => t.OrderDate, type: "string", group: "Acquisition" },
];

export const INVENTORY_TABLET_DEFAULT_COLUMNS = [
  "InventoryId", "SerialNumber", "TabletEntityId", "Brand", "ModelId", "TabletType", "Vendor", "OrderDate",
];

export const INVENTORY_TABLET_DEFAULT_VIEW: Step[] = [
  {
    kind: "select",
    // Tablet column renders the tablet name (via cellLinks); show Model ID
    // beside it rather than a duplicate name column.
    fields: ["InventoryId", "SerialNumber", "TabletEntityId", "Brand", "ModelId", "TabletType", "Vendor", "OrderDate"],
  },
  // Multi-key sort. JS Array.sort is stable, so insert in reverse order
  // of significance: least → most significant. Final ordering: Brand,
  // then Tablet, then InventoryId.
  { kind: "sort", field: "InventoryId", direction: "asc" },
  { kind: "sort", field: "TabletEntityId", direction: "asc" },
  { kind: "sort", field: "Brand", direction: "asc" },
];

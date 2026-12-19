import type { Software } from "../schemas.js";
import {
  SOFTWARE_KINDS, SOFTWARE_ORIGINS, SOFTWARE_STATUSES, SOFTWARE_TARGET_SCOPES, SOFTWARE_AI_ASSISTANCE,
} from "../schemas.js";
import type { FieldDisplayDef, Step } from "@thesevenpens/queriton";
import {
  softwareKindLabel, softwarePlatformsLabel, softwareLicenseLabel, softwareTargetsLabel,
  SOFTWARE_RELATIONSHIP_LABELS,
} from "../software/software-helpers.js";

export type { Software } from "../schemas.js";

export const SOFTWARE_FIELD_GROUPS = ["Software", "Driver", "Links"];

const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

export const SOFTWARE_FIELDS: FieldDisplayDef<Software>[] = [
  // Software
  { key: "EntityId", label: "Entity ID", getValue: (s) => s.EntityId, type: "string", group: "Software" },
  { key: "Name", label: "Name", getValue: (s) => s.Name, type: "string", group: "Software" },
  { key: "Publisher", label: "Publisher", getValue: (s) => s.Publisher, type: "string", group: "Software" },
  {
    key: "Kind", label: "Kind", getValue: (s) => s.Kind, getDisplayValue: (s) => softwareKindLabel(s.Kind),
    type: "enum", enumValues: [...SOFTWARE_KINDS], group: "Software",
  },
  {
    key: "Origin", label: "Origin", getValue: (s) => s.Origin, getDisplayValue: (s) => title(s.Origin),
    type: "enum", enumValues: [...SOFTWARE_ORIGINS], group: "Software",
  },
  // Stored codes joined ("MACOS, WINDOWS"), so `Platforms contains MACOS` works.
  {
    key: "Platforms", label: "Platforms", getValue: (s) => s.Platforms.join(", "),
    getDisplayValue: (s) => softwarePlatformsLabel(s), type: "string", group: "Software",
  },
  { key: "PlatformNotes", label: "Platform Notes", getValue: (s) => s.PlatformNotes ?? "", type: "string", group: "Software" },
  { key: "FirstReleaseDate", label: "First Release", getValue: (s) => s.FirstReleaseDate ?? "", type: "string", group: "Software" },
  {
    key: "Status", label: "Status", getValue: (s) => s.Status ?? "", getDisplayValue: (s) => (s.Status ? title(s.Status) : ""),
    type: "enum", enumValues: [...SOFTWARE_STATUSES], group: "Software",
  },
  {
    key: "License", label: "License", getValue: (s) => s.License ?? "",
    getDisplayValue: (s) => softwareLicenseLabel(s.License), type: "string", group: "Software",
  },
  { key: "TechStack", label: "Tech Stack", getValue: (s) => (s.TechStack ?? []).join(", "), type: "string", group: "Software" },
  {
    key: "AIAssistance", label: "AI Assistance", getValue: (s) => s.AIAssistance ?? "",
    getDisplayValue: (s) => (s.AIAssistance ? title(s.AIAssistance) : ""),
    type: "enum", enumValues: [...SOFTWARE_AI_ASSISTANCE], group: "Software",
  },
  { key: "LastReviewed", label: "Last Reviewed", getValue: (s) => s.LastReviewed ?? "", type: "string", group: "Software" },
  { key: "Notes", label: "Notes", getValue: (s) => s.Notes ?? "", type: "string", group: "Software" },
  // Driver
  {
    key: "BasedOn", label: "Based On", getValue: (s) => (s.BasedOn ?? []).map((b) => b.SoftwareId).join(", "),
    getDisplayValue: (s) => (s.BasedOn ?? [])
      .map((b) => `${SOFTWARE_RELATIONSHIP_LABELS[b.Relationship] ?? b.Relationship} ${b.SoftwareId.split(".")[2]}`)
      .join("; "),
    type: "string", group: "Driver",
  },
  {
    key: "Relationship", label: "Relationship", getValue: (s) => (s.BasedOn ?? []).map((b) => b.Relationship).join(", "),
    type: "string", group: "Driver",
  },
  { key: "RelationshipNote", label: "Relationship Note", getValue: (s) => s.RelationshipNote ?? "", type: "string", group: "Driver" },
  {
    key: "TargetScope", label: "Target Scope", getValue: (s) => s.TargetScope ?? "",
    getDisplayValue: (s) => (s.TargetScope ? title(s.TargetScope) : ""),
    type: "enum", enumValues: [...SOFTWARE_TARGET_SCOPES], group: "Driver",
  },
  {
    key: "Targets", label: "Target Tablets", getValue: (s) => softwareTargetsLabel(s), type: "string", group: "Driver",
  },
  {
    key: "TargetTabletIds", label: "Target Tablet IDs",
    getValue: (s) => (s.Targets ?? []).map((t) => t.TabletEntityId).filter(Boolean).join(", "),
    type: "string", group: "Driver",
  },
  // Links
  { key: "RepoURL", label: "Repository", getValue: (s) => s.RepoURL ?? "", type: "string", group: "Links" },
  { key: "HomepageURL", label: "Homepage", getValue: (s) => s.HomepageURL ?? "", type: "string", group: "Links" },
  { key: "DocsPage", label: "Docs Page", getValue: (s) => s.DocsPage ?? "", type: "string", group: "Links" },
];

export const SOFTWARE_DEFAULT_COLUMNS = [
  "Name", "Publisher", "Kind", "Platforms", "BasedOn", "Targets", "License", "FirstReleaseDate", "Status",
];

export const SOFTWARE_DEFAULT_VIEW: Step[] = [
  { kind: "select", fields: [...SOFTWARE_DEFAULT_COLUMNS] },
  { kind: "sort", field: "FirstReleaseDate", direction: "desc" },
];

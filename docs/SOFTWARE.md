# Software

`data/software/software.json` holds one record per software **product** that
matters to tablet users: community tablet drivers, front-ends for existing
drivers, driver patches, drawing and note-taking apps, and tablet utilities. It
replaces the hand-kept lists on the docs pages
[Community tablet drivers](https://docs.sevenpens.com/drawtab/guides/drivers/community-tablet-drivers)
and [List of apps](https://docs.sevenpens.com/drawtab/apps/list-of-apps);
those pages keep Seven's notes and link to the Explorer's software lists.

Software is not the same as `Driver`. A `Driver` record is one vendor driver
**release** (`wacom.driver.6.4.8-1_windows`); a Software record is a product
(`opentabletdriver.software.opentabletdriver`).

## EntityId

`<publisher>.software.<slug>`, lowercase. The second segment names the type,
like every other EntityId, so `/entity/<id>` in the Explorer resolves it.

- The publisher segment is **not** a tablet brand. For a GitHub project it is
  the repo owner with punctuation dropped (`Next-Tablet-Driver` →
  `nexttabletdriver`); data-quality checks this against `RepoURL`. That is how
  three different projects called "nib" stay apart: `modfox.software.nibforwacom`,
  `jayminwest.software.nib`, `alvaldes.software.nib`.
- When a tablet brand publishes the software, use its brand code
  (`wacom.software.wacomcanvas`). Otherwise use the company with punctuation
  dropped (`adobe.software.photoshop`, `celsys.software.clipstudiopaint`).
- The slug is the product name, lowercase letters and digits.

## Fields

| Field | Notes |
| --- | --- |
| `Name`, `Publisher` | Display text. Publisher is the person or org as credited. |
| `Kind` | `DRIVER`, `DRIVER_FRONTEND` (UI over an existing driver), `DRIVER_PATCH` (extends a driver in place: kernel module, HID-BPF), `APP`, `UTILITY`. |
| `Origin` | `COMMUNITY`, `VENDOR` (a tablet brand's own), `COMMERCIAL`. |
| `Platforms` | `WINDOWS`, `MACOS`, `LINUX`, `ANDROID`, `IOS`, `IPADOS`, `CHROMEOS`, `WEB`. Detail the list can't hold ("macOS 15+, Apple silicon") goes in `PlatformNotes`. |
| `FirstReleaseDate` | `YYYY`, `YYYY-MM` or `YYYY-MM-DD`: when the project first appeared publicly. |
| `Categories` | `APP` / `UTILITY` only. Any of `PAINTING_2D`, `PIXEL_ART`, `SKETCHING`, `VECTOR`, `MODELING_3D`, `PHOTO_EDITING`, `PRESENTING`, `DIAGRAMMING`, `NOTE_TAKING`, `ANIMATION` (the docs list-of-apps headings). |
| `Pricing`, `PricingNote` | `APP` / `UTILITY` only. A list of `FREE`, `ONE_TIME` (includes perpetual licences), `SUBSCRIPTION`, `FREEMIUM`: an app sold both ways lists both (`["ONE_TIME", "SUBSCRIPTION"]`). Set only when known. Detail ("$15 on the Microsoft Store") goes in `PricingNote`. Store pages are `Links` of type `STORE`. |
| `Status` | Optional: `ACTIVE`, `BETA`, `ALPHA`, `EXPERIMENTAL`, `ARCHIVED`, `DISCONTINUED`. Left out when unknown. |
| `License`, `LicenseNote` | SPDX id (`MIT`, `GPL-3.0`) or `CUSTOM` (GitHub's NOASSERTION), `SOURCE_AVAILABLE`, `PROPRIETARY`, `UNSPECIFIED`. |
| `RepoURL`, `HomepageURL`, `Links` | `Links` has the same shape as tablet `Model.Links`. |
| `BasedOn` | `{ SoftwareId, Relationship }`, Relationship one of `FRONTEND`, `FORK`, `PORT`, `PATCH`, `DATA`, `REFERENCE`, `WHITE_LABEL`. On a driver kind, FRONTEND, FORK, PORT, PATCH and WHITE_LABEL mean "built on an existing driver" (`isBuiltOnExistingDriver`). |
| `RelationshipNote` | The wording BasedOn can't hold (credits, lineage of projects that have no record). |
| `TargetScope` | Any kind (a utility for one tablet line uses it too). `ALL_OF_BASE` (every tablet the BasedOn project supports), `BROAD`, `SPECIFIC`. |
| `Targets` | `{ TabletEntityId?, Label, Tested? }`. Set `TabletEntityId` when DrawTabData has the tablet, which puts the project on that tablet's Explorer page. `Tested`: `TESTED` by the maintainer, or only `LISTED`. |
| `TargetSummary` | Optional short name for a long `Targets` list ("Legacy Wacom serial tablets"). List views show it with the tablet count; without one, a long list is cut to "+N more". The detail page, filters, search and exports always use every tablet. |
| `TargetNote` | Free text about targets. |
| `TechStack` | List of languages and frameworks. |
| `AIAssistance`, `AIAssistanceNote` | `DISCLOSED` or `NOT_DISCLOSED`. |
| `DocsURL` | The project's own official documentation. For OpenTabletArtist that is on docs.sevenpens.com, because Seven makes it. |
| `DocsPage` | Seven's own documentation for the software, in addition to the official docs (OpenTabletDriver). Leave it out when docs.sevenpens.com only lists the software or has notes on it. |
| `LastReviewed` | `YYYY-MM-DD` when a person last checked the record. |
| `Notes` | Short factual summary. Opinions stay in the docs. |

## Checks

`npm run data-quality` validates the schema and:

- EntityId shape, and the publisher segment against the GitHub owner;
- `BasedOn` names an existing Software record, and not itself;
- `Targets[].TabletEntityId` names an existing tablet;
- only `APP` / `UTILITY` carry `Categories` / `Pricing`; `SPECIFIC` needs Targets; `TargetSummary` needs Targets;
  `ALL_OF_BASE` needs BasedOn.

## Adding a project

Edit `data/software/software.json` (keep records in EntityId order), give the
record a new UUID in `_id`, then run `npm run format-data` and
`npm run data-quality`. Projects other records build on (OpenTabletDriver,
Linux Wacom, DIGImend, Hawku TabletDriver) are records too, so "everything
built on OTD" is a query.

# Pressure tiers

**Audience:** contributors and data consumers.

`data/reference/pressure-tiers.json` is the single source of truth for the
letter tiers used to rank pens by initial activation force (IAF) and maximum
pressure (MAX). Every tool that shows a tier reads it from this file. Don't
define or copy the limits anywhere else.

The file holds one entry per metric. `Tiers` is ordered from the lowest force
up, and `Unit` is always gram-force (`gf`). **`Min` is included in the tier and
`Max` is not**; `Max: null` means there is no upper limit.

| IAF tier | Force (gf) |
|---|---|
| S+ | under 1 |
| S | 1 to 2 |
| A | 2 to 4 |
| B | 4 to 6 |
| C | 6 to 10 |
| D | 10 to 13 |
| F | 13 and over |

| MAX tier | Force (gf) |
|---|---|
| F | under 100 |
| D | 100 to 200 |
| C | 200 to 300 |
| B | 300 to 400 |
| A | 400 to 500 |
| S | 500 to 900 |
| X | 900 and over |

The two sets of letters differ on purpose: IAF runs from F to S+, MAX from F
to X. X is not better than S. It marks pens that need too much force to reach
full pressure comfortably.

## Reading the tiers

- In a browser: `ds.getPressureTiers()` or `loadPressureTiersFromURL(baseUrl)`.
- In Node: `loadPressureTiersFromDisk(dataDir)`.
- At build time: import the JSON file.
- `pressureTierOf(scale, force)` in `lib/pressure/tiers.ts` returns the tier a
  reading falls in.

`npm run data-quality` checks that each metric's tiers start at 0, leave no gap
or overlap, and end without an upper limit.

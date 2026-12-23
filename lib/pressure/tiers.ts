/**
 * Looks up the letter tier for a pressure reading. The tiers themselves are
 * data (`data/reference/pressure-tiers.json`, docs/PRESSURE-TIERS.md); never
 * restate them in code.
 */

import type { PressureTier, PressureTierScale } from "../schemas.js";

/** The tier a force falls in: the lower limit is included, the upper is not. */
export function pressureTierOf(scale: PressureTierScale, force: number): PressureTier | undefined {
  return scale.Tiers.find((t) => force >= t.Min && (t.Max === null || force < t.Max));
}

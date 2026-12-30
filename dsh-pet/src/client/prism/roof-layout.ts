import type { PrismRoster } from './preferences.ts';

/** The only physical boundaries are the ends of the input card. */
export function roofLayout(cardWidth: number, roster: PrismRoster) {
  const mains = roster.startsWith('quad') ? 4 : roster.startsWith('r:') ? 1 : 2;
  const minis = roster.endsWith('minis') ? 3 : 0;
  // Match the rig's 14px edge clearance, 44px bodies, 26px crabs and 6px gaps.
  const minimum = 28 + mains * 44 + minis * 26 + (mains + minis - 1) * 6;
  const width = Math.max(cardWidth, minimum);
  const count = mains + minis;
  const homes = count === 1 ? [width * 0.65] : Array.from({ length: count }, (_, i) => width * (i + 1) / (count + 1));
  return { width, scale: cardWidth / width, homes };
}

/**
 * Local preferences for the Prism-derived pixel companions.
 * Adapted for dsh-pet on 2026-12-22; this module does not read Prism settings.
 * GPL-3.0-only. See third_party/prism for original copyright and notices.
 * @module dsh-pet/src/client/prism/preferences
 */

export const PRISM_ROSTERS = ['crab', 'minis', 'quad', 'quad-minis', 'r:c1', 'r:k1', 'r:d1', 'r:w1'] as const;
export type PrismRoster = (typeof PRISM_ROSTERS)[number];

export interface PrismPreferences {
  readonly enabled: boolean;
  readonly roster: PrismRoster;
  readonly reducedMotion: boolean;
}

export const DEFAULT_PRISM_PREFERENCES: PrismPreferences = {
  enabled: false,
  roster: 'crab',
  reducedMotion: false,
};

const STORAGE_KEY = 'dsh-pet:pixel-companions:v1';
const VALID_ROSTERS: readonly string[] = PRISM_ROSTERS;

export function isPrismRoster(value: unknown): value is PrismRoster {
  return typeof value === 'string' && VALID_ROSTERS.includes(value);
}

/** Accept only the small persisted schema; an old or malformed value never enables the module. */
export function readPrismPreferences(storage?: Pick<Storage, 'getItem'> | null): PrismPreferences {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PRISM_PREFERENCES;
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return DEFAULT_PRISM_PREFERENCES;
    const record = value as Record<string, unknown>;
    return {
      enabled: record.enabled === true,
      roster: isPrismRoster(record.roster) ? record.roster : DEFAULT_PRISM_PREFERENCES.roster,
      reducedMotion: record.reducedMotion === true,
    };
  } catch {
    return DEFAULT_PRISM_PREFERENCES;
  }
}

export function writePrismPreferences(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  preferences: PrismPreferences,
): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Private browsing or a full storage area must not disable the animation.
  }
}

export interface PrismPreferenceStore {
  get: () => PrismPreferences;
  subscribe: (listener: () => void) => () => void;
  patch: (patch: Partial<PrismPreferences>) => PrismPreferences;
}

/** A tiny external store shared by the settings card and the composer stage. */
export function createPrismPreferenceStore(
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null,
): PrismPreferenceStore {
  let state = readPrismPreferences(storage);
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    patch: (patch) => {
      state = {
        enabled: patch.enabled ?? state.enabled,
        roster: isPrismRoster(patch.roster) ? patch.roster : state.roster,
        reducedMotion: patch.reducedMotion ?? state.reducedMotion,
      };
      writePrismPreferences(storage, state);
      for (const listener of listeners) listener();
      return state;
    },
  };
}

export function campForModel(model: unknown): 'claude' | 'gemini' | 'gpt' | 'deepseek' {
  const value = model as { provider?: unknown; model?: unknown } | undefined;
  const name = `${typeof value?.provider === 'string' ? value.provider : ''} ${
    typeof value?.model === 'string' ? value.model : ''
  }`.toLowerCase();
  if (/claude|anthropic/.test(name)) return 'claude';
  if (/deepseek/.test(name)) return 'deepseek';
  if (/gpt|openai|codex/.test(name)) return 'gpt';
  return 'gemini';
}

/**
 * Settings card for Prism-derived pixel companions, added 2026-12-22.
 * Only mascot preferences are managed here; no other Prism setting is exposed.
 * GPL-3.0-only. Original notices: third_party/prism.
 * @module dsh-pet/src/client/prism/settings-card
 */
import type { ChangeEvent, FunctionComponent } from 'react';
import { makeUiKit } from '../settings/ui.ts';
import type { SettingsRuntime } from '../settings/runtime.ts';
import type * as ReactNS from 'react';
import { PRISM_ROSTERS, type PrismPreferenceStore, type PrismRoster } from './preferences.ts';

export function makePrismSettingsCard(
  rt: SettingsRuntime,
  preferences: PrismPreferenceStore,
): FunctionComponent {
  const useSyncExternalStore = rt.useSyncExternalStore as typeof ReactNS.useSyncExternalStore;
  const { h, t } = rt;
  const { cardHead, field, toggleCell } = makeUiKit({ h, t });

  return function PrismSettingsCard() {
    const config = useSyncExternalStore(preferences.subscribe, preferences.get);
    return h('div', {
      className: 'dsh-pet-cfg__card',
      children: [
        cardHead(t('pixelCompanionsTitle'), t('pixelCompanionsHint')),
        h('p', {
          style: { margin: '0', color: 'var(--dsw-alias-label-secondary)' },
          children: t('pixelCompanionsSummary'),
        }),
        h('div', {
          className: 'dsh-pet-cfg__grid2',
          children: [
            toggleCell('pixelCompanionsEnable', config.enabled, false, (enabled) => preferences.patch({ enabled })),
            field(
              t('pixelCompanionsRoster'),
              h(
                'select',
                {
                  className: 'dsh-pet-cfg__inp',
                  value: config.roster,
                  disabled: !config.enabled,
                  'aria-label': t('pixelCompanionsRoster'),
                  children: PRISM_ROSTERS.map((roster) =>
                    h('option', { key: roster, value: roster, children: t(`pixelCompanionsRoster.${roster}`) }),
                  ),
                  onChange: (event: ChangeEvent<HTMLSelectElement>) =>
                    preferences.patch({ roster: event.target.value as PrismRoster }),
                },
              ),
              t('pixelCompanionsRosterHint'),
            ),
            toggleCell('pixelCompanionsReducedMotion', config.reducedMotion, !config.enabled, (reducedMotion) =>
              preferences.patch({ reducedMotion }),
            ),
          ],
        }),
        h('small', {
          style: { color: 'var(--dsw-alias-label-tertiary)' },
          children: t('pixelCompanionsAttribution'),
        }),
      ],
    });
  };
}

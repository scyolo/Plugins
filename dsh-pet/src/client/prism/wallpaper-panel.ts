/** Optional Wallpaper Engine settings for the existing composer stage. */
import type { ChangeEvent, ReactElement } from 'react';
import { isPrismRoster, PRISM_ROSTERS, type PrismPreferenceStore } from './preferences.ts';
import type { PrismRuntime } from './stage.ts';

const WALLPAPER_ID = 'dsh-plugin-wallpaper-engine';
const SECTION_ID = 'dsh-pet-pixel-companions';
const BETA_CHANGED = 'we-beta-ext-state-changed';

interface ClientModules {
  activeRecords(): Iterable<{ id: string; exports: unknown }>;
  subscribeModules(listener: () => void): () => void;
}

interface Panel {
  readonly title: string;
  isActive(): boolean;
  render(): ReactElement | null;
}

// Wallpaper Engine 1.5.5 passes a checkbox event. Its button-based switch
// in 1.5.6 passes the new boolean value directly.
type SwitchChange = ChangeEvent<HTMLInputElement> | boolean;
const checkedValue = (value: SwitchChange) => typeof value === 'boolean' ? value : value.target.checked;

interface WallpaperHost {
  registerPanelSection(
    tab: string,
    id: string,
    descriptor: Panel & { id: string; subTab: string; order: number },
  ): unknown;
  switchRow(
    label: string,
    checked: boolean,
    onChange: (value: SwitchChange) => void,
    options: { key: string; hint?: string; tooltip?: string },
  ): ReactElement;
}

function isWallpaperHost(value: unknown): value is WallpaperHost {
  const host = value as Partial<WallpaperHost> | undefined;
  return typeof host?.registerPanelSection === 'function' && typeof host.switchRow === 'function';
}

// Wallpaper Engine 1.5.5 rejects duplicate ids and has no unregister method.
// Its permanent descriptor only holds this slot, never a disposed store or locale.
interface PanelSlot { current: Panel | null }
// DSH can re-evaluate this bundle while leaving the wallpaper registry alive.
// Keep the slot across reloads, without retaining a removed wallpaper host.
const SLOT_KEY = Symbol.for('dsh-pet.wallpaper-panel.v1');
type PanelRegistry = WeakMap<WallpaperHost['registerPanelSection'], PanelSlot>;

function getSlot(host: WallpaperHost): PanelSlot {
  const scope = window as Window & { [SLOT_KEY]?: PanelRegistry };
  const slots = scope[SLOT_KEY] ??= new WeakMap();
  const existing = slots.get(host.registerPanelSection);
  if (existing) return existing;
  const slot: PanelSlot = { current: null };
  host.registerPanelSection('appearance', SECTION_ID, {
    id: SECTION_ID,
    subTab: 'beta',
    order: 116, // Immediately after composer-mascots (115).
    get title() { return slot.current?.title ?? ''; },
    isActive: () => slot.current?.isActive() ?? false,
    render: () => slot.current?.render() ?? null,
  });
  slots.set(host.registerPanelSection, slot);
  return slot;
}

function refreshBeta() {
  window.dispatchEvent(new CustomEvent(BETA_CHANGED));
}

export function installWallpaperPanel(
  requireModule: (id: string) => unknown,
  rt: PrismRuntime,
  preferences: PrismPreferenceStore,
  t: (key: string) => string,
  modules?: ClientModules,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const { h, useSyncExternalStore } = rt;
  let detach: (() => void) | undefined;

  function connect(host: WallpaperHost) {
    let slot: PanelSlot;
    try {
      slot = getSlot(host);
    } catch (error) {
      console.warn('[dsh-pet] 壁纸面板未能注册像素伙伴', error);
      return;
    }

    const { switchRow } = host;
    function Card() {
      const config = useSyncExternalStore(preferences.subscribe, preferences.get);
      const title = t('pixelCompanionsTitle');
      const rosterLabel = t('pixelCompanionsRoster');
      return h('section', {
        className: 'we-picker__section',
        'data-dsh-pet-panel': 'pixel-companions',
        'aria-label': title,
        children: [
          h('span', { className: 'we-picker__section-label', children: title }, 'title'),
          switchRow(t('pixelCompanionsEnable'), config.enabled,
            value => preferences.patch({ enabled: checkedValue(value) }),
            { key: 'enable', hint: config.enabled ? t('pixelCompanionsWallpaperHint') : undefined }),
          config.enabled && h('label', {
            className: 'we-picker__ctl',
            children: [
              h('span', { className: 'we-picker__ctl-label', children: rosterLabel }, 'label'),
              h('select', {
                className: 'we-picker__props-select',
                'aria-label': rosterLabel,
                value: config.roster,
                onChange: (e: ChangeEvent<HTMLSelectElement>) => {
                  const roster = e.target.value;
                  if (isPrismRoster(roster)) preferences.patch({ roster });
                },
                children: PRISM_ROSTERS.map((roster) =>
                  h('option', { value: roster, children: t(`pixelCompanionsRoster.${roster}`) }, roster)),
              }, 'select'),
            ],
          }, 'roster'),
          config.enabled && switchRow(t('pixelCompanionsReducedMotion'), config.reducedMotion,
            value => preferences.patch({ reducedMotion: checkedValue(value) }),
            { key: 'motion', tooltip: t('pixelCompanionsReducedMotionHint') }),
        ],
      });
    }

    const panel: Panel = {
      get title() { return t('pixelCompanionsTitle'); },
      isActive: () => preferences.get().enabled,
      render: () => h(Card, {}),
    };
    slot.current = panel;
    let enabled = panel.isActive();
    const unsubscribe = preferences.subscribe(() => {
      if (slot.current !== panel || enabled === panel.isActive()) return;
      enabled = panel.isActive();
      refreshBeta();
    });
    detach = () => {
      unsubscribe();
      if (slot.current !== panel) return;
      slot.current = null;
      refreshBeta();
    };
    refreshBeta();
  }

  if (typeof modules?.subscribeModules === 'function' && typeof modules.activeRecords === 'function') {
    let current: unknown;
    const sync = () => {
      // DSH yields retained records first, followed by the current module. A
      // require here would create a dependency edge and notify us recursively.
      let next: unknown;
      for (const record of modules.activeRecords()) {
        if (record.id === WALLPAPER_ID) next = record.exports;
      }
      if (next === current) return;
      current = next;
      detach?.();
      detach = undefined;
      if (isWallpaperHost(next)) connect(next);
    };
    const unsubscribe = modules.subscribeModules(sync);
    sync();
    return () => {
      unsubscribe();
      detach?.();
    };
  }

  // Older DSH versions only expose the synchronous factory require.
  function stopWaiting() {
    window.removeEventListener(BETA_CHANGED, probe);
    window.removeEventListener('load', probe);
    window.clearTimeout(retry);
  }
  function probe() {
    let host: unknown;
    try {
      host = requireModule(WALLPAPER_ID);
    } catch {
      return; // Optional plugin, possibly loaded later than dsh-pet.
    }
    if (!isWallpaperHost(host)) return;
    stopWaiting();
    connect(host);
  }
  window.addEventListener(BETA_CHANGED, probe);
  window.addEventListener('load', probe, { once: true });
  const retry = window.setTimeout(probe, 1500);
  probe();
  return () => {
    stopWaiting();
    detach?.();
  };
}

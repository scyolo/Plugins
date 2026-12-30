/**
 * Prism pixel companion stage, adapted for dsh-pet on 2026-12-22.
 * Derived from dsh-prism/src/mascot.js (Obsidian Prism / RMvdesi).
 * GPL-3.0-only; original notices are retained in third_party/prism.
 * The stage shares the composer rim with optional Wallpaper Engine actors.
 * @module dsh-pet/src/client/prism/stage
 */
import type * as ReactNS from 'react';
import type { jsx } from 'react/jsx-runtime';
import type { PrismPreferenceStore } from './preferences.ts';
import { campForModel } from './preferences.ts';
import { attachWallpaperRoof, type GroundBody } from './wallpaper-roof.ts';

/** The native mascot engine uses a UMD wrapper; keep it off window.__ag*. */
export interface PrismRig {
  setRoof: (homes: number[]) => void;
  setState: (state: Record<string, unknown>) => void;
  resume: () => void;
  park: (parked?: boolean) => void;
  notify: (name: string, data?: Record<string, unknown>) => void;
  onUserType: (text: string) => void;
  syncPowerState: () => void;
  triggerDemo: (kind: string) => void;
  poke: (id: string) => void;
  dispose: () => void;
}

export interface PrismRigEngine {
  mountDualMascotStage: (host: HTMLElement, options: Record<string, unknown>) => PrismRig | null;
  normalizeMascotValue: (value: string) => string;
}

export interface PrismRuntime {
  readonly h: typeof jsx;
  readonly useState: typeof ReactNS.useState;
  readonly useEffect: typeof ReactNS.useEffect;
  readonly useRef: typeof ReactNS.useRef;
  readonly useSyncExternalStore: typeof ReactNS.useSyncExternalStore;
}

export interface PrismStageProps {
  readonly sessionId: string;
  readonly input?: { draft?: string };
  readonly session?: {
    running?: boolean;
    lastAgentError?: unknown;
    promptError?: unknown;
  };
  readonly useProjection: (name: string) => {
    next?: { provider?: string; model?: string };
    lastUsed?: { provider?: string; model?: string };
  };
  readonly useTheme?: <T>(selector: (theme: { active: { colorScheme: string } }) => T) => T;
}

/**
 * Prism geometry (dsh-prism/src/style.css + vendor/prism-dock/mascot.css):
 * The absolute positioning keeps the dock out of the composer's flex gaps.
 * The 84px stage is aligned with the measured top edge of the card.
 */
export const PRISM_STAGE_CSS = `
[data-composer-seat] [class*="_composerStack"]:has(.dsh-pet-prism-roof){position:relative}
.dsh-pet-prism-roof{position:absolute;left:0;top:0;right:0;height:0;overflow:visible;pointer-events:none;user-select:none;z-index:22;isolation:isolate;color:var(--dsw-alias-label-primary)}
.dsh-pet-prism-star{position:absolute;left:-2px;top:-2px;width:5px;height:5px;z-index:43;background:#fffde1;box-shadow:0 -4px #ffd460,4px 0 #ffd460,0 4px #ffd460,-4px 0 #ffd460;filter:drop-shadow(0 0 3px #ffaf34);pointer-events:none}
/* Only the controls in the workspace row take clicks above the sprites. */
[data-composer-seat]:has(.dsh-pet-prism-roof) [class*="_heroWorkspaceRow"]{pointer-events:none;z-index:25}
[data-composer-seat]:has(.dsh-pet-prism-roof) [class*="_heroWorkspaceRow"] :is(button,[role="button"],a,input,select,[tabindex]){pointer-events:auto}
[data-composer-seat]:has(.dsh-pet-prism-roof) [class*="_heroWorkspaceRow"] :is(button,[role="button"]){
  --pet-chip-bg:color-mix(in srgb,var(--dsw-alias-bg-layer-1,Canvas) 62%,transparent);
  background-image:linear-gradient(var(--pet-chip-bg),var(--pet-chip-bg));backdrop-filter:blur(2px)
}
/* The rig assigns 24–39 to walking and dragging actors. Keep props and model
   buttons reachable inside the card, below the workspace controls outside it. */
[data-composer-seat]:has(.dsh-pet-prism-roof) [data-composer-card]:has([data-pmx-seasonal-host],[data-pmx-mascot-host]){z-index:23}
[data-pmx-mascot-host]:has(.dsh-pet-prism-stage),[data-composer-mascot-stage]:has(> .dsh-pet-prism-stage){z-index:auto}
[data-composer-card]:has(.dsh-pet-prism-stage) [data-pmx-seasonal-host]{z-index:40}
[data-composer-mascot-stage]:has(> .dsh-pet-prism-stage) .we-pmx-mascot-anchor{z-index:41}
[data-composer-mascot-stage] > .dsh-pet-prism-stage{z-index:auto}
/* Give the native atlas a fine pixel rim and nearby reflected light. */
[data-composer-seat]:has(.dsh-pet-prism-roof) .we-pmx-mascot-canvas{filter:drop-shadow(0 1px 0 rgba(13,19,34,.32)) drop-shadow(0 2px 2px rgba(12,19,34,.16))}
.we-pmx-mascot-anchor[data-roof-position]:not(.is-dragging,[data-composer-mascot-visiting]){left:var(--dsh-pet-roof-left)!important;transition:none}
.we-pmx-mascot-anchor[data-roof-bump] .we-pmx-mascot-clip{transform-origin:bottom center;animation:dsh-pet-greet .38s ease-out}
@keyframes dsh-pet-greet{30%{transform:scale(1.1,.84)}65%{transform:scale(.97,1.03)}}
.dsh-pet-prism-stage{position:absolute;left:0;right:0;width:auto;bottom:-3px;height:84px;z-index:22;visibility:visible;pointer-events:none;user-select:none;overflow:visible}
.dsh-pet-prism-stage .ag-v2-mascot-actor{position:absolute;left:0;bottom:0;width:96px;height:84px;pointer-events:none;cursor:grab;touch-action:none;transition:transform .22s cubic-bezier(.22,1,.36,1);outline:0}
/* Preserve the whole canvas for effects, but only grab the 46px around the sprite. */
.dsh-pet-prism-stage .ag-v2-mascot-actor:not([aria-hidden="true"])::before{content:"";position:absolute;inset:32px 25px 3px;pointer-events:auto}
.dsh-pet-prism-stage .ag-v2-mascot-actor::after{content:"";position:absolute;left:50%;bottom:0;width:46px;height:7px;transform:translateX(-50%);border-radius:999px;background:radial-gradient(ellipse at 50% 30%,#0b1024b3 0%,#17223b88 43%,#65738c18 72%,#0000 100%);pointer-events:none;z-index:0}
.dsh-pet-prism-stage .ag-v2-mascot-canvas{position:relative;z-index:1;width:96px;height:84px;display:block;image-rendering:pixelated;filter:drop-shadow(0 1px 0 rgba(13,19,34,.34)) drop-shadow(0 1px 1px rgba(13,19,34,.18));pointer-events:none}
.dsh-pet-prism-stage .ag-v2-mascot-actor:focus-visible::before,.dsh-pet-prism-stage .ag-v2-mini-crab-canvas:focus-visible{border-radius:8px;box-shadow:0 0 0 2px var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary))}
/* Crop the 10 transparent rows below the feet out of the hit box and focus ring. */
.dsh-pet-prism-stage .ag-v2-mini-pile{position:absolute;left:12px;bottom:3px;height:22px;pointer-events:none;z-index:20}
.dsh-pet-prism-stage .ag-v2-mini-crab-canvas{position:absolute;left:0;bottom:0;width:40px;height:22px;object-fit:cover;object-position:top;image-rendering:pixelated;filter:drop-shadow(0 1px 0 #111a2ab0) drop-shadow(0 1px 1px #17274448);pointer-events:none;transition:transform .1s linear}
.dsh-pet-prism-stage :is(.ag-v2-mascot-actor,.ag-v2-mini-crab-canvas)[data-direct="1"],.dsh-pet-prism-stage .ag-v2-mascot-actor:active{transition:none!important;will-change:transform}
.dsh-pet-prism-stage :is(.ag-v2-mascot-actor,.ag-v2-mini-crab-canvas):is(:active,[data-dragging="1"]){cursor:grabbing!important}
.dsh-pet-prism-stage[data-ag-cs-motion="off"] :is(.ag-v2-mascot-actor,.ag-v2-mini-crab-canvas){transition:none!important}
@media (prefers-reduced-motion:reduce){.dsh-pet-prism-stage :is(.ag-v2-mascot-actor,.ag-v2-mini-crab-canvas){transition:none!important}}
`;

export function makePrismStage(
  rt: PrismRuntime,
  engine: PrismRigEngine,
  preferences: PrismPreferenceStore,
  t: (key: string) => string,
): ReactNS.FunctionComponent<PrismStageProps> {
  const { h, useState, useEffect, useRef, useSyncExternalStore } = rt;
  const prepareActors = (stage: HTMLElement) => {
    for (const actor of stage.querySelectorAll<HTMLElement>('[data-mascot-id], [data-mini-crab]')) {
      actor.tabIndex = 0;
      actor.setAttribute('role', 'button');
      if (!actor.getAttribute('aria-label')) actor.setAttribute('aria-label', actor.dataset.miniCrab || actor.dataset.mascotId || 'Pixel companion');
    }
  };

  return function PrismCompanionStage(props: PrismStageProps) {
    const config = useSyncExternalStore(preferences.subscribe, preferences.get);
    const colorScheme = props.useTheme?.((theme) => theme.active.colorScheme) ?? 'dark';
    const selected = props.useProjection?.('modelSelection');
    const camp = campForModel(selected?.next ?? selected?.lastUsed);
    const rootRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const rigRef = useRef<PrismRig | null>(null);
    const firstDraft = useRef(props.input?.draft);
    const firstRunning = useRef(props.session?.running);
    const [focused, setFocused] = useState(() => !document.hidden && document.hasFocus());
    const [systemReduced, setSystemReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [mountError, setMountError] = useState(false);
    const [mountAttempt, setMountAttempt] = useState(0);
    const reduced = config.reducedMotion || systemReduced;

    useEffect(() => {
      const query = window.matchMedia('(prefers-reduced-motion: reduce)');
      const change = () => setSystemReduced(query.matches);
      query.addEventListener('change', change);
      return () => query.removeEventListener('change', change);
    }, []);

    useEffect(() => {
      const root = rootRef.current;
      if (!root || !config.enabled) return;
      // The rig owns this node. It can follow the wallpaper stage without
      // reparenting a React child or recreating actors on every tab switch.
      const stage = document.createElement('div');
      stage.className = 'dsh-pet-prism-stage ag-cs-dual-stage';
      stage.setAttribute('role', 'group');
      stage.setAttribute('aria-label', t('pixelCompanionsTitle'));
      stage.dataset.agCsMotion = root.dataset.agCsMotion;
      stage.dataset.agCsTheme = colorScheme;
      root.appendChild(stage);
      firstDraft.current = props.input?.draft;
      firstRunning.current = props.session?.running;
      setFocused(!document.hidden && document.hasFocus());
      setMountError(false);
      let rig: PrismRig | null = null;
      let roof: ReturnType<typeof attachWallpaperRoof>;
      try {
        rig = engine.mountDualMascotStage(stage, {
          mascot: engine.normalizeMascotValue(config.roster),
          onActorTap: (actor: HTMLElement) => roof?.acknowledge(actor),
          onRoofStep: (now: number, width: number, bodies: GroundBody[]) => roof?.step(now, width, bodies),
          onRoofVisit: () => roof?.invite(),
          hasRoofModels: () => roof?.hasModels() ?? false,
          isPlayingCatch: (actor?: HTMLElement) => roof?.playing(actor),
          camp,
          reducedMotion: reduced,
          streaming: !!props.session?.running,
          hasError: !!(props.session?.lastAgentError || props.session?.promptError),
          isolated: true,
          themeRoot: root,
          styleScope: '.dsh-pet-prism-stage',
          storage: {
            getItem: (key: string) => window.localStorage.getItem(`dsh-pet:prism:${key}`),
            setItem: (key: string, value: string) => window.localStorage.setItem(`dsh-pet:prism:${key}`, value),
            removeItem: (key: string) => window.localStorage.removeItem(`dsh-pet:prism:${key}`),
          },
          leftReserveWidth: 8,
          rightReserveWidth: 8,
        });
      } catch (error) {
        console.error('[dsh-pet] Prism pixel companion mount failed', error);
        rig?.dispose();
      }
      if (!rig) {
        stage.remove();
        setMountError(true);
        return;
      }
      stageRef.current = stage;
      rigRef.current = rig;
      rig.resume();
      prepareActors(stage);
      roof = attachWallpaperRoof(root, stage, rig, preferences);
      const observer = new IntersectionObserver((entries) => {
        if (!entries[0]) return;
        if (entries[0].isIntersecting) rig?.resume();
        else rig?.park(true);
      });
      observer.observe(stage);
      let lastPing = 0;
      const wake = () => {
        setFocused(true);
        const now = Date.now();
        if (now - lastPing > 8000) {
          lastPing = now;
          rig?.notify('activity', {});
        }
      };
      const key = (event: KeyboardEvent) => {
        const actor = (event.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-mascot-id], [data-mini-crab]');
        if (!actor) return;
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (event.repeat) return;
          rig?.notify('activity', {});
          if (actor.dataset.miniCrab) rig?.triggerDemo('crabRide');
          else rig?.poke(actor.dataset.mascotId || 'cat');
          roof?.acknowledge(actor);
        }
      };
      const blur = () => setFocused(false);
      const focus = () => {
        setFocused(true);
        rig?.resume();
      };
      const visibility = () => {
        if (document.hidden) setFocused(false);
        else {
          setFocused(true);
          rig?.resume();
        }
      };
      stage.addEventListener('keydown', key);
      window.addEventListener('blur', blur);
      window.addEventListener('focus', focus);
      window.addEventListener('pointerdown', wake, { passive: true });
      window.addEventListener('keydown', wake, { passive: true });
      document.addEventListener('visibilitychange', visibility);
      return () => {
        roof?.dispose();
        observer.disconnect();
        window.removeEventListener('blur', blur);
        window.removeEventListener('focus', focus);
        window.removeEventListener('pointerdown', wake);
        window.removeEventListener('keydown', wake);
        document.removeEventListener('visibilitychange', visibility);
        stage.removeEventListener('keydown', key);
        rig?.dispose();
        stage.remove();
        stageRef.current = null;
        rigRef.current = null;
      };
    }, [config.enabled, props.sessionId, mountAttempt]);

    useEffect(() => {
      rigRef.current?.setState({
        mascot: config.roster,
        camp,
        reducedMotion: reduced,
        streaming: !!props.session?.running,
        hasError: !!(props.session?.lastAgentError || props.session?.promptError),
      });
      if (stageRef.current) prepareActors(stageRef.current);
      if (firstRunning.current !== props.session?.running) {
        firstRunning.current = props.session?.running;
        if (props.session?.running) rigRef.current?.notify('activity');
        else if (props.session?.lastAgentError || props.session?.promptError) {
          rigRef.current?.notify('streamDone', { error: true });
        } else rigRef.current?.notify('aura-complete');
      }
    }, [config.enabled, config.roster, config.reducedMotion, reduced, camp, props.session?.running, props.session?.lastAgentError, props.session?.promptError]);

    useEffect(() => {
      if (firstDraft.current !== props.input?.draft) {
        firstDraft.current = props.input?.draft;
        rigRef.current?.onUserType(props.input?.draft || '');
      }
    }, [props.input?.draft]);

    useEffect(() => {
      if (stageRef.current) {
        stageRef.current.dataset.agCsTheme = colorScheme;
        stageRef.current.dataset.agCsMotion = reduced ? 'off' : 'balanced';
      }
      rigRef.current?.syncPowerState();
    }, [colorScheme, focused, reduced]);

    if (!config.enabled) return null;
    return h(
      'div',
      {
        ref: rootRef,
        className: 'dsh-pet-prism-roof',
        'data-plugin': 'dsh-pet',
        'data-ag-cs-theme': colorScheme,
        'data-ag-cs-win-blur': focused ? '0' : '1',
        'data-ag-cs-ignore-rm': '0',
        'data-ag-cs-motion': reduced ? 'off' : 'balanced',
        children: [
          h('style', { 'data-dsh-pet-prism': 'stage', children: PRISM_STAGE_CSS }),
          mountError
            ? h('div', {
                role: 'status',
                style: { position: 'absolute', left: '12px', bottom: '12px', pointerEvents: 'auto', display: 'flex', gap: '8px', alignItems: 'center', padding: '6px 10px', border: '1px solid var(--dsw-alias-border-l2)', borderRadius: '8px', background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)' },
                children: [
                  h('span', { children: t('pixelCompanionsLoadFailed') }),
                  h('button', { type: 'button', onClick: () => setMountAttempt((value) => value + 1), children: t('pixelCompanionsRetry') }),
                ],
              })
            : null,
        ],
      },
    );
  };
}

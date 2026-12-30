import type { PrismPreferenceStore } from './preferences.ts';
import { roofLayout } from './roof-layout.ts';
import type { PrismRig } from './stage.ts';
import { createRoofPlay } from './wallpaper-play.ts';

const MASCOT = '[data-composer-mascot-button]';
const CARD = '[data-composer-card]';
const STAGE = '[data-composer-mascot-stage]';
const TARGETS = [MASCOT, CARD, STAGE].join(',');
const ANCHOR = '.we-pmx-mascot-anchor';

export interface GroundBody {
  id: string;
  center: number;
  radius: number;
}

function modelOnRoof(button: HTMLElement, index: number) {
  const anchor = button.closest<HTMLElement>(ANCHOR)!;
  return {
    button, anchor, petting: false,
    heading: index % 2 ? 1 : -1,
    pace: 3 + (index % 3) * 0.35,
    restUntil: performance.now() + (index ? 900 * index : 5400),
    walkUntil: 0, bumpUntil: 0,
  };
}
type RoofModel = ReturnType<typeof modelOnRoof>;

function faceWalk(model: RoofModel, direction = 0) {
  const { anchor } = model;
  const facing = direction ? (direction > 0 ? 'right' : 'left') : undefined;
  if (anchor.dataset.roofWalk === facing) return;
  if (facing) anchor.dataset.roofWalk = facing;
  else delete anchor.dataset.roofWalk;
  anchor.dispatchEvent(new Event('dsh-pet:roof-walk'));
}

function releasePosition(model: RoofModel) {
  const { anchor } = model;
  faceWalk(model);
  delete anchor.dataset.roofBump;
  delete anchor.dataset.roofPosition;
  anchor.style.removeProperty('--dsh-pet-roof-left');
  model.restUntil = performance.now() + 2500;
  model.walkUntil = 0;
}

export function attachWallpaperRoof(
  root: HTMLElement, stage: HTMLElement, rig: PrismRig, preferences: PrismPreferenceStore,
) {
  const composer = root.closest<HTMLElement>('[data-composer-seat]');
  if (!composer) return;
  const game = createRoofPlay(root, stage, rig);
  let frame = 0;
  let card: HTMLElement | null = null;
  let models: RoofModel[] = [];
  let nextVisitor = 0;
  let layer: HTMLElement | null = null;
  let previousWidth = 0;
  let previousRoster = '';
  const hasModels = () => models.length > 0 && !!layer?.isConnected && !layer.classList.contains('is-hidden');

  function layout() {
    frame = 0;
    const rim = (layer ?? card)?.getBoundingClientRect();
    if (!rim?.width || layer?.classList.contains('is-hidden')) {
      stage.style.visibility = 'hidden';
      return;
    }
    const origin = layer ? null : root.getBoundingClientRect();
    const roster = preferences.get().roster;
    const width = layer?.clientWidth || rim.width;
    const plan = roofLayout(width, roster);
    // When joined, the model stage's bottom edge is the floor. With only
    // pixels enabled, measure that same edge from the absolute dock instead.
    Object.assign(stage.style, {
      visibility: 'visible', left: (origin ? rim.left - origin.left : 0) + 'px', right: 'auto', width: plan.width + 'px',
      bottom: ((origin ? origin.top - rim.top : 0) - 3 * plan.scale) + 'px', transformOrigin: 'left bottom',
      transform: plan.scale < 1 ? 'scale(' + plan.scale + ')' : '',
    });
    // Wallpaper actors have their own coordinates. Their position and the
    // workspace controls never change the track or reset an ongoing walk.
    if (previousWidth !== width || previousRoster !== roster) {
      rig.setRoof(plan.homes);
      previousWidth = width;
      previousRoster = roster;
    }
  }
  function relayout() {
    game.stop();
    for (const model of models) faceWalk(model);
    if (!frame) frame = requestAnimationFrame(layout);
  }
  const stateOf = ({ anchor }: RoofModel) => anchor.dataset.composerMascotState ?? layer?.dataset.composerMascotState;

  function play(model: RoofModel, source: 'idle' | 'companion' | 'mascot', actor?: HTMLElement) {
    if (!game.play(model.button, source, actor)) return false;
    for (const player of models) {
      if (game.playsWith(player.anchor)) faceWalk(player);
    }
    return true;
  }

  function reactToMascot(changes: MutationRecord[]) {
    for (const model of models) {
      const { anchor, button } = model;
      const state = stateOf(model);
      if (anchor.dataset.composerMascotVisiting && game.playsWith(anchor)) game.yieldToVisit(anchor);
      if (changes.some(record => record.target === anchor &&
          (record.attributeName === 'data-composer-mascot-home' || anchor.dataset.composerMascotVisiting ||
            anchor.classList.contains('is-dragging')))) releasePosition(model);
      if (state !== 'idle' && state !== 'pet') {
        faceWalk(model);
        if (game.playsWith(anchor)) game.stop();
      }
      if (state === 'pet' && !model.petting && root.dataset.agCsMotion !== 'off') {
        const box = button.getBoundingClientRect();
        const surface = stage.getBoundingClientRect();
        if (surface.width) {
          const x = (box.left + box.width / 2 - surface.left) * stage.clientWidth / surface.width;
          rig.notify('ripple', { x });
          play(model, 'mascot');
        }
      }
      model.petting = state === 'pet';
    }
  }

  function acknowledge(actor: HTMLElement) {
    const box = actor.getBoundingClientRect();
    const center = box.left + box.width / 2;
    const distance = ({ anchor }: RoofModel) => {
      const rect = anchor.getBoundingClientRect();
      return Math.abs(rect.left + rect.width / 2 - center);
    };
    return [...models].sort((a, b) => distance(a) - distance(b)).some(model => play(model, 'companion', actor));
  }

  function invite() {
    for (let i = 0; i < models.length; i++) {
      const index = (nextVisitor + i) % models.length;
      if (play(models[index], 'idle')) {
        nextVisitor = index + 1;
        return true;
      }
    }
    return false;
  }

  // All contacts use the rig's logical coordinates, before the next frame is
  // drawn. No new animation timer and no writes to anyone's saved position.
  function step(now: number, width: number, bodies: GroundBody[]) {
    if (!models.length || !layer || !layer.clientWidth || layer.classList.contains('is-hidden') ||
        document.documentElement.matches('[data-pmx-gpu="0"],[data-prismux-gpu="0"]')) return;
    const scale = width / layer.clientWidth;
    const walkers = models.filter(model => model.anchor.hasAttribute('data-composer-mascot-home') &&
      (stateOf(model) === 'idle' || stateOf(model) === 'sleep') && !model.anchor.dataset.composerMascotVisiting &&
      !model.anchor.classList.contains('is-dragging') && !game.playsWith(model.anchor));
    // Read the entire row before changing any position. Models have a square
    // texture with transparent margins. Only its middle two thirds collide.
    const actors = walkers.map(model => {
      const { anchor } = model;
      const size = anchor.offsetWidth;
      return {
        model, id: anchor.dataset.mascotId!, size,
        center: (anchor.offsetLeft + size / 2) * scale,
        radius: size * scale / 3,
      };
    });
    const peers: (GroundBody & { model?: RoofModel })[] = [...bodies, ...actors];
    for (const actor of actors) {
      const { model, center, radius, size } = actor;
      const { anchor } = model;
      if (now >= model.restUntil && anchor.dataset.roofBump) delete anchor.dataset.roofBump;
      if (now < model.restUntil) continue;
      if (!model.walkUntil) model.walkUntil = now + 4400 + Math.random() * 2800;
      let crowded = false;
      let passing = false;
      for (const peer of peers) {
        if (peer === actor) continue;
        const dx = peer.center - center;
        const gap = Math.abs(dx) - (radius + peer.radius);
        if (gap < 5) crowded = true;
        // Cross quickly instead of walking in lockstep behind another body.
        if (gap < -6) {
          passing = true;
          if (peer.model?.heading === model.heading && dx * model.heading > 0 && now >= model.bumpUntil) {
            model.heading *= -1;
            model.bumpUntil = now + 1200;
          }
        }
        // A short recoil, then continue past each other. The contact window
        // prevents bouncing repeatedly when a narrow roof is already crowded.
        if (now < model.bumpUntil || (peer.model && now < peer.model.bumpUntil) ||
            dx * model.heading <= 0 || gap < -6 || gap > model.pace + 2) continue;
        bump(model, peer.id, now);
        if (peer.model) bump(peer.model, actor.id, now);
        else rig.notify('roof-bump', { id: peer.id, direction: -model.heading });
        break;
      }
      if (!crowded && now >= model.walkUntil) {
        faceWalk(model);
        model.walkUntil = 0;
        model.restUntil = now + 1600 + Math.random() * 2200;
        continue;
      }
      const edge = Math.max(0, width - size * scale);
      const speed = passing ? 6 : model.pace;
      const stride = model.heading * (now < model.restUntil ? -model.pace : speed);
      const left = Math.max(0, Math.min(edge, center - size * scale / 2 + stride));
      if (left === 0 || left === edge) model.heading = left === 0 ? 1 : -1;
      if (now >= model.restUntil) faceWalk(model, model.heading);
      if (!anchor.dataset.roofPosition) anchor.dataset.roofPosition = '1';
      anchor.style.setProperty('--dsh-pet-roof-left', 'min(' + (100 * left / width) + '%, max(0px, 100% - ' + size + 'px))');
    }
  }

  function bump(model: RoofModel, peerId: string, now: number) {
    faceWalk(model);
    model.anchor.dataset.roofBump = peerId;
    model.restUntil = now + 400;
    model.bumpUntil = now + 2400;
  }

  const sizes = new ResizeObserver(relayout);
  const visibility = new MutationObserver(relayout);
  const state = new MutationObserver(reactToMascot);
  const bind = () => {
    const wasShared = hasModels();
    sizes.disconnect();
    visibility.disconnect();
    state.disconnect();
    layer = composer.querySelector(STAGE);
    card = layer?.closest<HTMLElement>(CARD) ?? Array.from(composer.querySelectorAll<HTMLElement>(CARD))
      .find(candidate => !candidate.closest('[hidden], [inert], [aria-hidden="true"]')) ?? null;
    const surface = layer ?? root;
    if (stage.parentElement !== surface) surface.appendChild(stage);
    const buttons = Array.from(layer?.querySelectorAll<HTMLElement>(MASCOT) ?? []);
    const previous = models;
    models = buttons.filter(button => button.closest(ANCHOR)).map((button, index) =>
      previous.find(model => model.button === button) ?? modelOnRoof(button, index));
    for (const model of previous) if (!models.includes(model)) releasePosition(model);
    sizes.observe(root);
    sizes.observe(composer);
    if (card) sizes.observe(card);
    if (layer) {
      sizes.observe(layer);
      state.observe(layer, { attributes: true, attributeFilter: ['data-composer-mascot-state'] });
      for (const model of models) {
        model.petting = stateOf(model) === 'pet';
        state.observe(model.anchor, { attributes: true, attributeFilter: [
          'data-composer-mascot-state', 'data-composer-mascot-home', 'data-composer-mascot-visiting', 'class',
        ] });
      }
      visibility.observe(layer, { attributes: true, attributeFilter: ['class', 'data-composer-mascot-harness'] });
    }
    if (wasShared !== hasModels()) rig.syncPowerState();
    visibility.observe(root, { attributes: true, attributeFilter: ['data-ag-cs-motion', 'data-ag-cs-win-blur'] });
    relayout();
  };
  const changes = new MutationObserver(records => {
    for (const record of records) {
      if (root.contains(record.target)) continue;
      for (const node of [...record.addedNodes, ...record.removedNodes]) {
        if (node instanceof Element && (node.matches(TARGETS) || node.querySelector(TARGETS))) return bind();
      }
    }
  });
  composer.addEventListener('pointerdown', game.press, true);
  window.addEventListener('resize', relayout);
  document.addEventListener('visibilitychange', game.stop);
  changes.observe(composer, { childList: true, subtree: true });
  const unsubscribe = preferences.subscribe(relayout);
  stage.style.visibility = 'hidden';
  bind();
  return {
    acknowledge, invite, step, hasModels,
    playing: game.playing,
    dispose() {
      unsubscribe();
      changes.disconnect();
      sizes.disconnect();
      visibility.disconnect();
      state.disconnect();
      game.stop();
      for (const model of models) releasePosition(model);
      cancelAnimationFrame(frame);
      composer.removeEventListener('pointerdown', game.press, true);
      window.removeEventListener('resize', relayout);
      document.removeEventListener('visibilitychange', game.stop);
    },
  };
}

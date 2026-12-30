import type { PrismRig } from './stage.ts';

const ACTORS = '[data-mascot-id], [data-mini-crab]';
const MODEL_ANCHORS = '.we-pmx-mascot-anchor[data-mascot-id]';
const IDLE_INVITE_REST_MS = 1400;
const isDraggingAnchor = (anchor: HTMLElement) =>
  anchor.classList.contains('is-dragging') || anchor.dataset.dragging === '1';

/** A short game of catch. Animate the real wallpaper anchor so its atlas,
 * speech bubble, drag handler and saved home position stay together. */
export function createRoofPlay(root: HTMLElement, stage: HTMLElement, rig: PrismRig) {
  let visit: Animation | undefined;
  let sparkMotion: Animation | undefined;
  let spark: HTMLElement | undefined;
  let catchTimer = 0;
  let catchAt = 0;
  let previous: HTMLElement | undefined;
  let playingAnchor: HTMLElement | undefined;
  let playingParticipants = new Set<HTMLElement>();
  let previousModelPartner: HTMLElement | undefined;
  let idleInviteCount = 0;
  let handoff: AbortController | undefined;
  let pointerHold: AbortController | undefined;
  let heldPointer: number | undefined;
  let nextIdleInviteAt = 0;
  let respond: (() => void) | undefined;
  let partnerCatchAt = 0;
  let partnerRespond: (() => void) | undefined;

  function stopAnimations() {
    clearTimeout(catchTimer);
    respond = undefined;
    partnerRespond = undefined;
    if (visit) nextIdleInviteAt = performance.now() + IDLE_INVITE_REST_MS;
    visit?.cancel();
    visit = undefined;
    playingAnchor = undefined;
    playingParticipants.clear();
    sparkMotion?.cancel();
    sparkMotion = undefined;
    spark?.remove();
    spark = undefined;
  }

  function stop() {
    handoff?.abort();
    handoff = undefined;
    pointerHold?.abort();
    pointerHold = undefined;
    heldPointer = undefined;
    stopAnimations();
  }

  function yieldToVisit(anchor: HTMLElement) {
    const source = playingAnchor;
    if (!source) return stop();
    const style = getComputedStyle(source);
    const visibleLeft = parseFloat(style.left) + (parseFloat(style.translate) || 0);
    stop();
    if (source !== anchor) {
      const width = source.closest<HTMLElement>('[data-composer-mascot-stage]')!.clientWidth;
      source.dataset.roofPosition = '1';
      source.style.setProperty('--dsh-pet-roof-left',
        'min(' + (100 * visibleLeft / width) + '%, max(0px, 100% - ' + source.offsetWidth + 'px))');
      return;
    }
    // Start the native seasonal walk at the visible catch position. Using
    // its left transition keeps the wallpaper controller's drag handoff intact.
    const targetLeft = source.style.left;
    const transition = source.style.transition;
    source.style.transition = 'none';
    source.style.left = visibleLeft + 'px';
    void source.offsetLeft;
    source.style.transition = transition;
    source.style.left = targetLeft;
  }

  // A press pauses the star's timeline, including the delay before the throw.
  // Resuming it must not replay an already delivered response.
  function scheduleCatch() {
    if (!sparkMotion || (!respond && !partnerRespond)) return;
    const currentTime = Number(sparkMotion.currentTime) || 0;
    const partnerDue = !!partnerRespond && (!respond || partnerCatchAt <= catchAt);
    const dueAt = partnerDue ? partnerCatchAt : catchAt;
    const callback = partnerDue ? partnerRespond : respond;
    if (!callback) return;
    const remaining = dueAt - currentTime;
    if (remaining > 0) {
      catchTimer = window.setTimeout(scheduleCatch, Math.max(16, remaining));
      return;
    }
    callback();
    if (partnerDue) partnerRespond = undefined;
    else respond = undefined;
    scheduleCatch();
  }

  function press(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return;
    pointerHold?.abort();
    const pointer = event.pointerId;
    const hold = new AbortController();
    pointerHold = hold;
    heldPointer = pointer;
    const clearHold = () => {
      if (pointerHold !== hold) return;
      hold.abort();
      pointerHold = undefined;
      heldPointer = undefined;
    };
    const releaseHold = (ev: PointerEvent) => {
      if (ev.pointerId === pointer) clearHold();
    };
    window.addEventListener('pointerup', releaseHold, { signal: hold.signal });
    window.addEventListener('pointercancel', releaseHold, { signal: hold.signal });
    window.addEventListener('lostpointercapture', releaseHold, { signal: hold.signal });
    window.addEventListener('blur', clearHold, { signal: hold.signal });

    if (!visit || handoff) return;
    const button = event.target instanceof Element && event.target.closest<HTMLElement>('[data-composer-mascot-button]');
    const anchor = button && button.closest<HTMLElement>('.we-pmx-mascot-anchor');
    if (!button || !anchor || !playingParticipants.has(anchor)) return;

    // Hold the exact frame under the pointer until the wallpaper controller
    // decides whether this is a tap or a drag.
    visit.pause();
    sparkMotion?.pause();
    clearTimeout(catchTimer);
    // Older wallpaper controllers start at their saved position. Newer ones
    // measure the rendered position at pointerdown themselves.
    const offset = anchor !== playingAnchor || anchor.dataset.composerDragOrigin === 'visual' ? 0 :
      (parseFloat(getComputedStyle(anchor).translate) || 0) * anchor.getBoundingClientRect().width / anchor.offsetWidth;
    handoff = new AbortController();
    const { signal } = handoff;
    const move = (ev: PointerEvent) => {
      if (!ev.isTrusted || ev.pointerId !== pointer || !isDraggingAnchor(anchor)) return;
      // The host coalesces moves into one frame. Feed it the corrected
      // coordinate after its own threshold check and before that frame.
      if (offset) button.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, pointerId: pointer, pointerType: ev.pointerType, buttons: ev.buttons,
        clientX: ev.clientX + offset, clientY: ev.clientY,
      }));
      if (visit) stopAnimations();
    };
    const release = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      handoff?.abort();
      handoff = undefined;
      if (ev.type !== 'pointerup' || isDraggingAnchor(anchor)) {
        stop();
        return;
      }
      visit?.play();
      sparkMotion?.play();
      scheduleCatch();
    };
    // React handles the native move on the inner overlay before it bubbles here.
    root.closest<HTMLElement>('[data-composer-seat]')?.addEventListener('pointermove', move, { signal });
    window.addEventListener('pointerup', release, { signal });
    window.addEventListener('pointercancel', release, { signal });
    window.addEventListener('lostpointercapture', release, { signal });
    window.addEventListener('blur', stop, { signal });
  }

  function play(mascot: HTMLElement | null, source: 'idle' | 'mascot' | 'companion', tapped?: HTMLElement) {
    const anchor = mascot?.closest<HTMLElement>('.we-pmx-mascot-anchor');
    const layer = mascot?.closest<HTMLElement>('[data-composer-mascot-stage]');
    if (!anchor || !layer || !mascot || !anchor.animate || mascot.matches(':disabled') ||
      isDraggingAnchor(anchor) || anchor.dataset.composerMascotVisiting || layer.classList.contains('is-hidden') ||
      root.dataset.agCsMotion === 'off' || document.hidden ||
      document.documentElement.matches('[data-pmx-gpu="0"],[data-prismux-gpu="0"]')) return false;
    const state = anchor.dataset.composerMascotState ?? layer.dataset.composerMascotState;
    if (state && state !== 'idle' && state !== 'pet') return false;
    if (handoff || visit || (source === 'idle' && (heldPointer !== undefined ||
      state === 'pet' || performance.now() < nextIdleInviteAt))) return false;
    const actors = Array.from(stage.querySelectorAll<HTMLElement>(ACTORS));
    if (tapped && !actors.includes(tapped)) return false;
    const home = anchor.getBoundingClientRect();
    const x = home.left + home.width / 2;
    const track = layer.getBoundingClientRect();
    if (!home.width || !track.width || !track.height) return false;
    const modelAnchors = [...layer.querySelectorAll<HTMLElement>(MODEL_ANCHORS)];
    if (actors.some(actor => actor.dataset.dragging === '1') ||
      modelAnchors.some(candidate => isDraggingAnchor(candidate))) return false;
    const modelPartner = source === 'idle' && (idleInviteCount + 1) % 3 === 0 ?
      modelAnchors
        .filter(candidate => {
          if (candidate === anchor || isDraggingAnchor(candidate) || candidate.dataset.composerMascotVisiting ||
            candidate.querySelector<HTMLElement>('[data-composer-mascot-button]')?.matches(':disabled')) return false;
          const candidateState = candidate.dataset.composerMascotState ?? layer.dataset.composerMascotState;
          if (candidateState && candidateState !== 'idle') return false;
          const box = candidate.getBoundingClientRect();
          return box.width > 0 && box.height > 0;
        })
        .map(candidate => {
          const box = candidate.getBoundingClientRect();
          const dx = box.left + box.width / 2 - x;
          const repeatPenalty = candidate === previousModelPartner ? 120 : 0;
          return { anchor: candidate, box, score: Math.abs(dx) + repeatPenalty };
        })
        .sort((a, b) => a.score - b.score)[0] : undefined;
    const candidates = actors.map(actor => {
      const rect = actor.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      const dx = center - x;
      const score = Math.abs(Math.abs(dx) - 150) + (actor === previous ? 180 : 0);
      return { actor, rect, dx, score };
    });
    const actorTarget = tapped ? candidates.find(c => c.actor === tapped) :
      candidates.sort((a, b) => a.score - b.score)[0];
    const target = modelPartner ? {
      actor: undefined, partnerAnchor: modelPartner.anchor, rect: modelPartner.box,
      dx: modelPartner.box.left + modelPartner.box.width / 2 - x,
    } : actorTarget ? {
      actor: actorTarget.actor, partnerAnchor: undefined, rect: actorTarget.rect, dx: actorTarget.dx,
    } : undefined;
    if (!target || !target.rect.width) return false;
    const { actor, partnerAnchor, rect, dx } = target;
    previous = partnerAnchor ? undefined : actor;
    if (partnerAnchor) previousModelPartner = partnerAnchor;
    if (source === 'idle') idleInviteCount += 1;
    const id = actor?.dataset.mascotId || actor?.dataset.miniCrab || '';
    const direction = Math.sign(dx);
    // Only the card edges limit travel. The star can reach a more distant friend.
    const room = direction < 0 ? home.left - track.left : track.right - home.right;
    const reach = Math.abs(dx) - home.width / 2 - (partnerAnchor ? rect.width / 2 : actor?.dataset.miniCrab ? 20 : 28);
    const stride = direction * Math.max(0, Math.min(96, room, reach));
    const anchorScale = home.width / anchor.offsetWidth;
    const approach = Math.max(500, Math.round(Math.abs(stride) * 9));
    const duration = 2 * approach + 1100;
    const stance = (offset: number, distance: number, height = 1) => ({
      offset: offset / duration, transformOrigin: 'center bottom', easing: 'ease-in-out',
      translate: distance / anchorScale + 'px 0', transform: 'scaleY(' + height + ')',
    });
    visit = anchor.animate([
      stance(0, 0), stance(approach, stride), stance(approach + 120, stride, 0.89),
      stance(approach + 300, stride), stance(approach + 820, stride),
      stance(approach + 950, stride, 0.91), stance(approach + 1100, stride), stance(duration, 0),
    ], { duration });
    playingAnchor = anchor;
    playingParticipants = new Set([anchor, ...(partnerAnchor ? [partnerAnchor] : [])]);
    visit.onfinish = event => { if (visit === event.target) stopAnimations(); };

    // Both actors are measured in the viewport. Project their positions into
    // the shared layer so a scaled pixel stage does not also scale the flight.
    const onLayer = (left: number, top: number) => ({
      x: (left - track.left) * layer.clientWidth / track.width,
      y: (top - track.top) * layer.clientHeight / track.height,
    });
    const native = onLayer(x + stride, home.top);
    const catchPartner = onLayer(x + dx, partnerAnchor ? rect.top + rect.height / 2 : rect.bottom - rect.height * 0.65);
    const [from, to] = source === 'companion' ? [catchPartner, native] : [native, catchPartner];
    const step = (offset: number, distance: number, y: number) => ({
      offset, transform: 'translate(' + distance + 'px,' + y + 'px)', easing: 'ease-in-out',
    });
    const peak = Math.min(from.y, to.y) - 32;
    const middle = (from.x + to.x) / 2;
    spark = document.createElement('span');
    spark.className = 'dsh-pet-prism-star';
    spark.setAttribute('aria-hidden', 'true');
    layer.appendChild(spark);
    sparkMotion = spark.animate([
      { ...step(0, from.x, from.y), opacity: 0 }, { ...step(0.25, middle, peak), opacity: 1 },
      { ...step(0.5, to.x, to.y), opacity: 1 }, { ...step(0.75, middle, peak), opacity: 1 },
      { ...step(1, from.x, from.y), opacity: 0 },
    ], { duration: 1000, delay: approach, fill: 'both' });
    const catchDelay = source === 'companion' ? 880 : partnerAnchor ? 520 : 420;
    catchAt = approach + catchDelay;
    // The visiting model catches the inbound throw or the returning star.
    partnerCatchAt = approach + (source === 'companion' ? 500 : 980);
    partnerRespond = source === 'companion' || source === 'idle' ? () => {
      if (anchor.isConnected) anchor.dispatchEvent(new Event('dsh-pet:roof-catch', { bubbles: true }));
    } : undefined;
    respond = () => {
      if (!anchor.isConnected) return;
      if (partnerAnchor?.isConnected) {
        partnerAnchor.dispatchEvent(new Event('dsh-pet:roof-catch', { bubbles: true }));
      } else if (actor?.isConnected) {
        rig.notify('roof-catch', { id, direction: -direction });
      }
    };
    scheduleCatch();
    return true;
  }
  return {
    play, press, stop, yieldToVisit,
    playing: (actor?: HTMLElement) => !!visit && (!actor || actor === previous),
    playsWith: (anchor: HTMLElement) => !!visit && playingParticipants.has(anchor),
  };
}

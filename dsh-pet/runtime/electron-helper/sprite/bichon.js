'use strict';

// Walk displacement uses a mostly linear stride so its paw contacts remain phase-aligned with travel.
// The quintic edge has zero velocity at the start and finish, with a unit tangent into the linear middle.
const WALK_EDGE = 0.12;

function walkProgress(progress) {
  const edgeEase = (value) => {
    const t = value / WALK_EDGE;
    return WALK_EDGE * (3 * t ** 5 - 8 * t ** 4 + 6 * t ** 3);
  };

  if (progress < WALK_EDGE) return edgeEase(progress);
  if (progress > 1 - WALK_EDGE) return 1 - edgeEase(1 - progress);
  return progress;
}

// 比熊使用自己的日常动作序列，不把视频版的吃饭、道具和人形舞蹈随机套在坐姿犬身上。
// 沿用 PetSprite 的交互、事件和回执；唯一的播放时钟是 GLB 的 AnimationMixer。
Object.assign(PetSprite.prototype, {
  playBichon(name, once, playbackId, walk) {
    const dragging = this.dragState.dragging && this.animations.drag.includes(name);
    const loop = dragging || !once;
    this.bichonManualAction = !!this.bichonManualRequest && !loop;
    this.bichonManualRequest = false;
    if (this.playback && this.playback !== playbackId) {
      this.reportPlayback(this.playback, 'cancelled', 'superseded');
    }
    this.playback = playbackId || null;
    this.bichonWaiting = false;
    const activeWalk = walk || null;
    this.bichonWalk = activeWalk;
    this.anim = name;
    this.once = loop;
    if (this.bichonLoadError) {
      this.bichonWalk = null;
      this.bichonManualAction = false;
      if (this.pendingSquash) {
        this.pendingSquash = false;
        if (this.bichonCanvas) this.startSquash(this.bichonCanvas);
      }
      if (playbackId) {
        if (this.playback === playbackId) this.playback = null;
        this.reportPlayback(playbackId, 'failed', 'stage-load');
      }
      return;
    }
    const start = (stage) => {
      if (this.bichonDisposed || (playbackId && this.playback !== playbackId)) return;
      const started = stage.play(
        name,
        !loop,
        () => {
          if (activeWalk && this.bichonWalk === activeWalk) this.bichonWalk = null;
          this.handleEnded();
        },
        activeWalk,
      );
      // Explicit playback IDs may run under a freeze, but automatic actions stay paused.
      // Applying the pause here covers walks too, including requests queued before GLB load.
      stage.setPaused(this.frozen && !(started && (playbackId || this.bichonManualAction)));
      if (!started) {
        this.bichonManualAction = false;
        if (activeWalk && this.bichonWalk === activeWalk) this.bichonWalk = null;
        if (playbackId) {
          if (this.playback === playbackId) this.playback = null;
          this.reportPlayback(playbackId, 'failed', 'unknown-animation');
        }
        if (this.pendingSquash) {
          this.pendingSquash = false;
          if (this.bichonCanvas) this.startSquash(this.bichonCanvas);
        }
        // Keep one recovery attempt. A missing fallback clip must not recursively call playIdle.
        if (!this.frozen && !this.bichonRecovering) {
          this.bichonRecovering = true;
          try {
            this.playIdle();
          } finally {
            this.bichonRecovering = false;
          }
        }
        return;
      }
      this.updateBichonHitRect?.(stage.currentClip ?? name);
      if (playbackId) {
        this.reportPlayback(playbackId, 'playing');
      }
      if (this.pendingSquash) {
        this.pendingSquash = false;
        this.startSquash(this.bichonCanvas);
      }
    };
    if (this.bichonStage) start(this.bichonStage);
    else {
      this.pendingBichon = start;
    }
  },

  bichonCanReact() {
    return (
      !this.dragState.active &&
      this.throwRef === null &&
      !this.bichonWalk &&
      this.anim !== 'land' &&
      !this.bichonManualAction &&
      !this.bichonLoadError &&
      !this.playback &&
      !this.frozen
    );
  },

  nextBichonAction() {
    const now = this.bichonStage?.mixer.time ?? 0;
    // 使用落点而非上次漫游终点作基准，避免每轮随机游走逐渐漂出屏幕。
    if (this.nextWalkAt == null) this.nextWalkAt = now + 7 + Math.random() * 4;
    // 常驻工作气泡只占用点击区域，不应像弹窗一样阻止漫游。
    const blocked = this.menuOpen || this.chatOpen || this.todoOpen || this.noteOpen || this.hoverBody;
    if (!this.pet.fixedEnabled && now >= this.nextWalkAt && !blocked) {
      if (this.walkBichon() === 'walk') return;
    }
    const working = this.workState && !['success', 'error'].includes(this.workState);
    if (working && !S.poolIncludes(this.animations.events?.workStatus ?? [], this.anim)) {
      if (this.resumeWorkStatusAnim()) return;
    }
    const daily = working
      ? ['listening', 'head_tilt', 'gaze_wander', 'look_around', 'tail_idle']
      : [
          'head_tilt',
          'look_around',
          'sniff',
          'tail_idle',
          'weight_shift',
          'ear_twitch',
          'lick_nose',
          'listening',
          'idle_breathe',
        ];
    this.playOnce(S.pick(daily, this.lastDaily));
    this.lastDaily = this.anim;
  },

  walkBichon(request, playbackId) {
    if (this.dragState.active || this.throwRef !== null || this.posFollow !== null || this.bichonWalk) return true;
    const x = this.pos.x;
    const y = this.pos.y;
    const space = this.throwSpaceOf();
    const bounds = space.bounds[S.screenOfBox(space, x, y)];
    if (!bounds) return false;
    const radius = this.size * 0.19;
    const home = this.bichonHome ?? x;
    this.bichonHome = home;
    const lo = Math.max(bounds.minX + 5, home - radius);
    const hi = Math.min(bounds.maxX - 5, home + radius);
    const step = radius * (0.79 + Math.random() * 0.08);
    const preferred = x < home ? 1 : x > home ? -1 : this.facing === 'right' ? 1 : -1;
    const available = (dir) => (dir > 0 ? hi - x : x - lo);
    const preferredAvailable = available(preferred);
    const alternateAvailable = available(-preferred);
    const fullStride = this.size * 0.08;
    // Prefer the home-facing direction, then use the side with more room.
    let dir = preferred;
    if (preferredAvailable < step && alternateAvailable > preferredAvailable) dir = -preferred;
    const room = Math.max(0, available(dir));
    const twoCycle = room >= step;
    // Fall back to one complete stride when two cycles do not fit.
    if (!twoCycle && room < fullStride) return false;
    const cycles = twoCycle ? 2 : 1;
    const distance = twoCycle ? step : fullStride;
    this.facing = dir > 0 ? 'right' : 'left';
    this.nextWalkAt = (this.bichonStage?.mixer.time ?? 0) + 10 + Math.random() * 5;
    this.playBichon(request || 'walk', true, playbackId, {
      cycles,
      advance: (p) => {
        this.sendBounds(x + dir * distance * walkProgress(p), y);
        this.customPos = {
          rx: (this.pos.x + this.halfW) / VIEW.w,
          ry: (this.pos.y + this.halfH) / VIEW.h,
        };
      },
    });
    return request || 'walk';
  },

  settleBichon() {
    const space = this.throwSpaceOf();
    const { x, y } = this.pos;
    const b = space.bounds[S.screenOfBox(space, x, y)];
    if (b) this.sendBounds(Math.max(b.minX, Math.min(x, b.maxX)), Math.max(b.minY, Math.min(y, b.maxY)));
    this.customPos = {
      rx: (this.pos.x + this.halfW) / VIEW.w,
      ry: (this.pos.y + this.halfH) / VIEW.h,
    };
    this.bichonHome = this.pos.x;
    this.nextWalkAt = null;
    if (!this.sleeping && !this.frozen) this.playOnce('land');
  },
});

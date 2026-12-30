import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test, type TestContext } from 'node:test';
import * as physics from '../shared/physics.ts';
import * as pickers from '../shared/pickers.ts';
import { WORK_STATUS_INDEX } from '../shared/work-status.ts';

class PetSprite {
  declare settleBichon: () => void;
  declare walkBichon: (request?: string, playbackId?: string) => string | boolean;
  declare stopMove: () => void;
  declare onMenuAction: (leaf: { anim: string }, keepFacing?: boolean) => void;
  declare anim: string;
  declare frozen: boolean;
  declare bichonHome: number | null;
}

Object.assign(globalThis, { PetSprite, S: { ...physics, ...pickers, WORK_STATUS_INDEX }, VIEW: { w: 1000, h: 800 } });
const require = createRequire(import.meta.url);
require('../../runtime/electron-helper/sprite/menu.js');
for (const name of ['bichon', 'playback', 'motion']) require(`../../runtime/electron-helper/sprite/${name}.js`);

type Walk = { advance: (progress: number) => void; cycles: number };
type Clip = { name: string; ended: () => void; walk: Walk | null };

function setup(
  t: TestContext,
  options: { size?: number; facing?: 'left' | 'right'; random?: number; areaWidth?: number } = {},
) {
  t.mock.method(Math, 'random', () => options.random ?? 0.5);
  const areas = [{ x: 0, y: 0, width: options.areaWidth ?? 1000, height: 800 }];
  const size = options.size ?? 100;
  const space = physics.throwSpace({ areas, panels: areas, size, sideAllow: 0 });
  const mixer = { time: 0 };
  const clips: Clip[] = [];
  const playbackReports: { id: string; status: string; reason?: string }[] = [];
  let stagePaused = false;
  let nextPlayStarted = true;
  const pet = Object.assign(new PetSprite(), {
    isBichon: true,
    pet: { id: 'test', fixedEnabled: false },
    animations: {
      drag: [],
      moves: { actions: [{ name: '螃蟹走路' }] },
      events: { workStatus: ['listening'] },
    },
    workState: 'thinking',
    workOn: true,
    frozen: false,
    facing: options.facing ?? 'right',
    size,
    halfW: size / 2,
    halfH: (size * 9) / 32,
    pos: { x: 400, y: 300 },
    dragState: { active: false },
    throwRef: null,
    moveRef: null,
    moveToken: 0,
    posFollow: null,
    posFollowToken: 0,
    walkStops: 0,
    closeMenu() {},
    reportPlayback(id: string, status: string, reason?: string) {
      playbackReports.push({ id, status, reason });
    },
    throwSpaceOf: () => space,
    sendBounds(x: number, y: number) {
      this.pos = { x, y };
    },
    bichonStage: {
      mixer,
      setPaused(next: boolean) {
        stagePaused = !!next;
      },
      stopWalk() {
        pet.walkStops++;
      },
      play(name: string, once: boolean, ended: () => void, walk: Walk | null) {
        assert.ok(once, `${name} must end to continue the chain`);
        const started = nextPlayStarted;
        nextPlayStarted = true;
        if (started) clips.push({ name, ended, walk });
        return started;
      },
    },
  });
  pet.settleBichon();
  // 每次自然结束只能触发一次播放，否则后一次会立即覆盖前一次。
  function finish(seconds = 1) {
    mixer.time += seconds;
    const count = clips.length;
    clips[count - 1]!.ended();
    assert.equal(clips.length, count + 1, clips.map((clip) => clip.name).join(' → '));
    return clips.at(-1)!;
  }
  return {
    pet,
    finish,
    bounds: space.bounds[0]!,
    clips,
    playbackReports,
    stagePaused: () => stagePaused,
    failNextPlay: () => {
      nextPlayStarted = false;
    },
  };
}

test('工作气泡不阻止短程漫游，走完恢复工作，多轮不漂离落点', (t) => {
  const { pet, finish } = setup(t);
  assert.equal(finish().name, 'listening');
  for (let i = 0; i < 6; i++) {
    const start = pet.pos.x;
    const { name, walk } = finish(16);
    assert.equal(name, 'walk');
    assert.ok(walk);
    assert.equal(walk.cycles, 2);
    const radius = pet.size * 0.19;
    const distance = radius * 0.83;
    walk.advance(0.06);
    const early = Math.abs(pet.pos.x - start);
    walk.advance(0.25);
    const quarter = Math.abs(pet.pos.x - start);
    walk.advance(0.5);
    const mid = Math.abs(pet.pos.x - start);
    walk.advance(0.75);
    const threeQuarter = Math.abs(pet.pos.x - start);
    walk.advance(0.94);
    const late = Math.abs(pet.pos.x - start);
    assert.ok(early / distance < 0.06);
    assert.ok(Math.abs(quarter / distance - 0.25) < 0.06);
    assert.ok(Math.abs(mid / distance - 0.5) < 0.06);
    assert.ok(Math.abs(threeQuarter / distance - 0.75) < 0.06);
    assert.ok(late / distance > 0.94);
    walk.advance(1);
    const end = pet.pos.x;
    assert.ok(mid > 0 && mid < Math.abs(end - start));
    assert.ok(Math.abs(end - 400) <= 19);
    assert.equal(pet.pos.y, 300);
    assert.equal(finish().name, 'listening');
  }
});

test('收紧步幅在小中大尺寸和左右朝向保持双周期与规划距离', (t) => {
  for (const size of [64, 160, 240, 640]) {
    for (const facing of ['left', 'right'] as const) {
      for (const random of [0, 1]) {
        const { pet } = setup(t, { size, facing, random });
        if (size >= 640) {
          pet.pos = { x: 180, y: 300 };
          pet.bichonHome = 180;
        }
        const start = pet.pos.x;
        assert.equal(pet.walkBichon(), 'walk');
        const walk = (pet as unknown as { bichonWalk: Walk }).bichonWalk;
        const radius = size * 0.19;
        const expected = radius * (0.79 + random * 0.08);
        assert.equal(walk.cycles, 2);
        walk.advance(1);
        assert.ok(Math.abs(Math.abs(pet.pos.x - start) - expected) <= 1);
        assert.equal(pet.pos.y, 300);
        assert.equal(pet.facing, facing);
      }
    }
  }
});

test('靠近 home 边界时优先选择有完整两周期空间的一侧', (t) => {
  const { pet } = setup(t, { facing: 'left' });
  pet.pos = { x: 20, y: 300 };
  pet.bichonHome = 20;
  const start = pet.pos.x;

  assert.equal(pet.walkBichon(), 'walk');
  const walk = (pet as unknown as { bichonWalk: Walk }).bichonWalk;
  assert.equal(walk.cycles, 2);
  assert.equal(pet.facing, 'right');
  walk.advance(1);
  assert.ok(pet.pos.x > start);
});

test('大尺寸边界空间不足时降为一周期，低于保护阈值则跳过', (t) => {
  const oneCycle = setup(t, { size: 900, areaWidth: 1100, facing: 'right' });
  oneCycle.pet.pos = { x: 100, y: 300 };
  oneCycle.pet.bichonHome = 100;
  assert.equal(oneCycle.pet.walkBichon(), 'walk');
  const oneWalk = (oneCycle.pet as unknown as { bichonWalk: Walk }).bichonWalk;
  assert.equal(oneWalk.cycles, 1);
  oneWalk.advance(1);
  assert.equal(oneCycle.pet.pos.x, 172);

  const skipped = setup(t, { size: 900, facing: 'right' });
  skipped.pet.pos = { x: 50, y: 300 };
  skipped.pet.bichonHome = 50;
  assert.equal(skipped.pet.walkBichon(), false);
  assert.equal(skipped.clips.length, 1);
});

test('中断走路后重新触发会按当前位置更新步行朝向', (t) => {
  const { pet } = setup(t);
  assert.equal(pet.walkBichon(), 'walk');
  const firstWalk = (pet as unknown as { bichonWalk: Walk }).bichonWalk;
  firstWalk.advance(0.5);
  assert.equal(pet.facing, 'right');
  const beforeStop = pet.pos.x;

  pet.stopMove();
  assert.equal(pet.walkStops, 1);
  assert.equal((pet as unknown as { bichonWalk: Walk | null }).bichonWalk, null);
  assert.equal(pet.pos.x, beforeStop);
  assert.equal(pet.walkBichon(), 'walk');
  assert.equal(pet.facing, 'left');
  const secondWalk = (pet as unknown as { bichonWalk: Walk }).bichonWalk;
  assert.equal(secondWalk.cycles, 2);
  secondWalk.advance(1);
  assert.ok(pet.pos.x < beforeStop);
});

test('菜单散步动作触发行走步态', (t) => {
  const { pet } = setup(t);
  pet.onMenuAction({ anim: 'walk' }, true);
  assert.equal(pet.anim, 'walk');
  assert.equal(pet.facing, 'right');
  const walk = (pet as unknown as { bichonWalk: Walk }).bichonWalk;
  assert.equal(walk.cycles, 2);
  walk.advance(1);
  assert.ok(pet.pos.x > 400);
});

test('冻结中显式散步会启动计时，结束后复冻并清除走路状态', (t) => {
  const { pet, clips, playbackReports, stagePaused } = setup(t);
  pet.frozen = true;

  assert.equal(pet.walkBichon('walk', 'walk-playback'), 'walk');
  assert.equal(stagePaused(), false);
  assert.equal(playbackReports.at(-1)?.status, 'playing');
  assert.ok((pet as unknown as { bichonWalk: Walk }).bichonWalk);

  clips.at(-1)!.ended();
  assert.equal(stagePaused(), true);
  assert.equal((pet as unknown as { bichonWalk: Walk | null }).bichonWalk, null);
  assert.deepEqual(
    playbackReports.map(({ status }) => status),
    ['playing', 'ended'],
  );
});

test('行走片段启动失败后回失败回执并释放走路锁', (t) => {
  const { pet, playbackReports, failNextPlay } = setup(t);
  failNextPlay();

  assert.equal(pet.walkBichon('walk', 'failed-walk'), 'walk');
  assert.deepEqual(playbackReports.at(-1), {
    id: 'failed-walk',
    status: 'failed',
    reason: 'unknown-animation',
  });
  assert.equal((pet as unknown as { bichonWalk: Walk | null }).bichonWalk, null);
  assert.equal(pet.anim, 'listening');
});

test('固定时继续播放原地动作，取消固定后恢复漫游', (t) => {
  const { pet, finish } = setup(t);
  pet.pet.fixedEnabled = true;
  finish();
  assert.equal(finish(16).walk, null);
  assert.deepEqual(pet.pos, { x: 400, y: 300 });
  pet.pet.fixedEnabled = false;
  assert.equal(finish().name, 'walk');
});

test('重新落地以屏幕边缘为新中心，重置等待时间并向内走', (t) => {
  const { pet, finish, bounds } = setup(t);
  finish();
  finish(8);
  pet.pos.x = bounds.maxX + 40;
  pet.settleBichon();
  assert.equal(pet.pos.x, bounds.maxX);
  assert.equal(finish(3).walk, null);
  const { walk } = finish(16);
  assert.ok(walk);
  walk.advance(1);
  assert.ok(pet.pos.x < bounds.maxX && pet.pos.x >= bounds.maxX - 19);
});

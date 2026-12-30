import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test, type TestContext } from 'node:test';
import * as physics from '../shared/physics.ts';
import { DRAG_THRESHOLD } from '../shared/constants.ts';
import { pick } from '../shared/pickers.ts';

class PetSprite {
  declare onPointerDown: (e: { button: number; screenX: number; screenY: number }) => void;
  declare onPointerMove: (e: { screenX: number; screenY: number }) => void;
  declare onPointerUp: () => void;
}

const globals = globalThis as unknown as Record<string, unknown>;
Object.assign(globals, {
  PetSprite,
  S: { ...physics, DRAG_THRESHOLD, pick },
  VIEW: { w: 1000, h: 800 },
  toLocal: (v: number) => v / 2,
  window: { __dshPetDebug: {} },
});
const require = createRequire(import.meta.url);
for (const name of ['input', 'motion', 'bichon', 'tilt']) require(`../../runtime/electron-helper/sprite/${name}.js`);

function grab(t: TestContext, sleeping = false, isBichon = true) {
  let now = 1000;
  let pending: (() => void) | undefined;
  t.mock.method(performance, 'now', () => now);
  globals.requestAnimationFrame = (cb: () => void) => {
    pending = cb;
    return 1;
  };
  globals.cancelAnimationFrame = () => {
    pending = undefined;
  };
  t.after(() => {
    delete globals.requestAnimationFrame;
    delete globals.cancelAnimationFrame;
  });
  const areas = [{ x: 0, y: 0, width: 1000, height: 800 }];
  const space = physics.throwSpace({ areas, panels: areas, size: 100, sideAllow: 0 });
  const played: string[] = [];
  const noop = () => {};
  const pet = Object.assign(new PetSprite(), {
    isBichon,
    sleeping,
    pet: { id: 'test' },
    animations: { drag: ['drag'], idle: [] },
    physics: { ...physics.DEFAULT_PHYSICS, petCollision: false, flightTilt: true },
    size: 100,
    halfW: 50,
    halfH: 50,
    pos: { x: 200, y: 300 },
    hit: { classList: { add: noop, remove: noop }, setPointerCapture: noop },
    dragState: {},
    dragFollow: null,
    dragFollowToken: 0,
    lastPressAt: 0,
    throwToken: 0,
    throwRef: null,
    tiltRef: null,
    tiltToken: 0,
    tiltDeg: 0,
    stopSquash: noop,
    stopMove: noop,
    stopThrow: noop,
    setTip: noop,
    syncInputBusy: noop,
    position: noop,
    resumeWorkStatusAnim: () => false,
    throwSpaceOf: () => space,
    playOnce: (name: string) => played.push(name),
    switchTo: (name: string) => played.push(name),
    sendBounds(x: number, y: number) {
      this.pos = { x, y };
    },
  });
  pet.onPointerDown({ button: 0, screenX: 420, screenY: 640 });
  pet.onPointerMove({ screenX: 580, screenY: 560 });
  function frame() {
    now += 20;
    assert.ok(pending);
    const cb = pending;
    pending = undefined;
    cb();
  }
  return { pet, played, frame };
}

for (const sleeping of [false, true]) {
  test(`比熊首帧前松手保留拖移和抓取偏移（sleeping=${sleeping}）`, (t) => {
    const { pet, played } = grab(t, sleeping);
    pet.onPointerUp();
    assert.deepEqual(pet.pos, { x: 280, y: 260 });
    assert.equal(pet.dragFollow, null);
    assert.deepEqual(played, sleeping ? [] : ['drag', 'land']);
  });
}

test('视频宠物仍按实时位置释放', (t) => {
  const { pet } = grab(t, false, false);
  pet.onPointerUp();
  assert.deepEqual(pet.pos, { x: 200, y: 300 });
});

for (const sleeping of [false, true]) {
  test(`比熊已跟随时从实时位置甩抛（sleeping=${sleeping}）`, (t) => {
    const { pet, frame, played } = grab(t, sleeping);
    frame();
    frame();
    const actual = { ...pet.pos };
    assert.ok(actual.x > 200 && actual.x < 280);
    pet.onPointerMove({ screenX: 820, screenY: 560 });
    pet.onPointerUp();
    assert.deepEqual(pet.pos, actual);
    frame();
    assert.ok(pet.pos.x > actual.x);
    assert.deepEqual(played, sleeping ? [] : ['drag', 'drop']);
    if (sleeping) assert.equal(pet.tiltDeg, 0);
  });
}

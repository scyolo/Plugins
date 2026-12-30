import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { DRAG_THRESHOLD } from '../shared/constants.ts';
import * as physics from '../shared/physics.ts';
import { pick } from '../shared/pickers.ts';
import { SleepStore, type SleepLeafData } from './sleep.ts';

const set = { start: '睡觉-开始', loop: '睡觉-循环', end: '睡觉-起来' };
const sleep = { sleeping: true, ...set } as const;
const wake = { sleeping: false } as const;
const noop = () => {};

class PetSprite {
  declare setSleep: (state: SleepLeafData) => void;
  declare applyFreeze: (next: boolean) => void;
  declare playOnce: (name: string, id?: string) => void;
  declare onPointerDown: (event: { button: number; screenX: number; screenY: number }) => void;
  declare onPointerMove: (event: { screenX: number; screenY: number }) => void;
  declare onPointerUp: () => void;
  declare onClick: (event: object) => void;
  declare sleepPhase: string | null;
  declare sleeping: boolean;
  declare anim: string;
}

// 在同一脚本作用域装载实际 mixin，不覆盖全局时钟，也不启动 Electron。
const context = createContext({
  PetSprite, S: { ...physics, pick, DRAG_THRESHOLD }, VIEW: { w: 1000, h: 800 },
  window: { __dshPetDebug: {} }, performance: { now: () => 1000 },
  toLocal: (v: number) => v, setTimeout: noop, isOpenShortcut: () => false, playClickSound: noop,
});
for (const name of ['input', 'playback', 'bichon']) {
  const url = new URL(`../../runtime/electron-helper/sprite/${name}.js`, import.meta.url);
  runInContext(readFileSync(url, 'utf8'), context, { filename: url.pathname });
}

function fixture() {
  const plays: string[] = [];
  const reports: string[][] = [];
  const requests: string[] = [];
  let paused = false;
  let ended: (() => void) | null = null;
  const areas = [{ x: 0, y: 0, width: 1000, height: 800 }];
  const space = physics.throwSpace({ areas, panels: areas, size: 100, sideAllow: 0 });
  const pet = Object.assign(new PetSprite(), {
    pet: { id: 'dog', fixedEnabled: true }, isBichon: true, frozen: false, sleeping: false,
    animations: { drag: ['drag'], clicks: ['blink'], idle: ['idle_breathe'] },
    workTimer: null, throwRef: null, dragState: { active: false, dragging: false }, lastPressAt: 0,
    physics: physics.DEFAULT_PHYSICS, pos: { x: 200, y: 300 }, halfW: 50, halfH: 50,
    hit: { classList: { add: noop, remove: noop }, setPointerCapture: noop },
    throwSpaceOf: () => space,
    sendBounds(x: number, y: number) { this.pos = { x, y }; },
    stopMove: noop, stopThrow: noop, stopSquash: noop, squashTarget: noop, renderBubble: noop,
    startDragFollow: noop, stopDragFollow: noop, setTip: noop, syncInputBusy: noop, position: noop,
    postSleepAction: (action: string) => requests.push(action),
    reportPlayback: (...args: string[]) => reports.push(args),
    // 对齐 stage.play：只保留当前单次动作的完成回调，循环和暂停均不能发 ended。
    bichonStage: {
      mixer: { time: 0 },
      setPaused(next: boolean) { paused = next; },
      play(name: string, once: boolean, callback: () => void) {
        plays.push(name);
        ended = once ? callback : null;
        return true;
      },
    },
  });
  function finish() {
    assert.equal(paused, false);
    assert.ok(ended, `${pet.anim} 应能自然结束`);
    const callback = ended;
    ended = null;
    callback();
  }
  function daily() {
    assert.equal(pet.sleeping, false);
    assert.equal(pet.sleepPhase, null);
    const previous = pet.anim;
    assert.ok(!Object.values(set).includes(previous));
    finish();
    assert.notEqual(pet.anim, previous, '日常动作应持续轮换');
  }
  return { pet, plays, reports, requests, finish, daily, paused: () => paused, looping: () => !ended };
}

test('趴下中途收到唤醒：由当前姿势接回起身，结束后继续日常', () => {
  const { pet, plays, finish, daily } = fixture();
  pet.setSleep(sleep);
  pet.setSleep(wake);
  assert.equal(pet.sleepPhase, 'end');
  finish();
  daily();
  assert.deepEqual(plays.filter((name) => Object.values(set).includes(name)), [set.start, set.end]);
});

test('趴下中途点击：不突然跳到点击动作，唤醒通知不重播', () => {
  const { pet, requests, plays, finish, daily } = fixture();
  pet.setSleep(sleep);
  pet.onClick({});
  assert.equal(pet.sleepPhase, 'start');
  assert.deepEqual(plays, [set.start]);
  pet.setSleep(wake);
  assert.deepEqual(requests, ['wake']);
  assert.deepEqual(plays, [set.start, set.end]);
  finish();
  daily();
});

test('拖动期间趴下完成，睡着后继续拖动、松手不抢占循环，连续唤醒只起身一次', () => {
  const { pet, plays, finish, looping, daily } = fixture();
  pet.setSleep(sleep);
  pet.onPointerDown({ button: 0, screenX: 220, screenY: 330 });
  pet.onPointerMove({ screenX: 260, screenY: 330 });
  finish();
  assert.equal(looping(), true);
  pet.onPointerMove({ screenX: 280, screenY: 330 });
  pet.onPointerUp();
  assert.equal(pet.pos.x, 260);
  assert.deepEqual(plays, [set.start, set.loop]);
  pet.setSleep(wake);
  pet.setSleep(wake);
  assert.deepEqual(plays, [set.start, set.loop, set.end]);
  finish();
  pet.setSleep(wake);
  daily();
});

test('冻结、解冻不重播睡眠三段，点播中断与完成各回执一次', () => {
  const { pet, plays, reports, paused, finish, daily } = fixture();
  pet.playOnce('blink', 'a');
  pet.setSleep(sleep);
  for (const name of [set.start, set.loop, set.end]) {
    const count = plays.length;
    assert.equal(pet.anim, name);
    pet.applyFreeze(true);
    assert.equal(paused(), true);
    pet.applyFreeze(false);
    assert.equal(paused(), false);
    assert.equal(plays.length, count);
    if (name === set.loop) pet.setSleep(wake);
    else finish();
  }
  daily();
  pet.playOnce('blink', 'b');
  finish();
  daily();
  assert.deepEqual(reports, [
    ['a', 'playing'], ['a', 'cancelled', 'superseded'], ['b', 'playing'], ['b', 'ended'],
  ]);
});

test('起身未结束又收到宿主新入睡：最终睡姿与 SleepStore 一致', () => {
  const { pet, finish, looping } = fixture();
  const store = new SleepStore({ onChange: (_, state) => pet.setSleep(state) });
  store.enter('dog', set);
  finish();
  store.wake('dog');
  assert.equal(pet.anim, set.end);
  assert.equal(store.enter('dog', set), true);
  // 允许直接切入新睡姿，或先播完起身再趴下。
  if (pet.anim === set.end) finish();
  if (pet.anim === set.start) finish();
  assert.equal(pet.sleeping, store.sleeping('dog'));
  assert.equal(pet.anim, set.loop);
  assert.equal(looping(), true);
});

// 视频版只替换媒体输出和随机选片，仍由实际的点击、睡眠及 ended 逻辑推进。
function videoFixture() {
  const f = fixture();
  const pet = f.pet as typeof f.pet & { handleEnded(): void };
  Object.assign(pet, {
    isBichon: false,
    switchTo(name: string, once: boolean) {
      pet.anim = name;
      pet.bichonStage.play(name, once, () => pet.handleEnded());
    },
    playIdle: () => pet.playOnce(pet.animations.idle[0]!),
  });
  return f;
}

test('视频宠物入睡中点击：立即播放点击回应，宿主确认时不再起身', () => {
  const { pet, requests, plays } = videoFixture();
  pet.setSleep(sleep);
  pet.onClick({});
  assert.deepEqual(requests, ['wake']);
  assert.equal(pet.sleeping, false);
  pet.setSleep(wake);
  assert.deepEqual(plays, [set.start, 'blink']);
});

test('视频宠物入睡中收到宿主唤醒：清除睡态，不播起身', () => {
  const { pet, plays } = videoFixture();
  pet.setSleep(sleep);
  pet.setSleep(wake);
  assert.equal(pet.sleeping, false);
  assert.equal(pet.sleepPhase, null);
  assert.deepEqual(plays, [set.start]);
});

test('视频宠物睡稳后点击：等宿主确认再起身一次，播完回到日常', () => {
  const { pet, requests, plays, finish, looping } = videoFixture();
  pet.setSleep(sleep);
  finish();
  pet.onClick({});
  assert.deepEqual(requests, ['wake']);
  assert.equal(looping(), true);
  assert.deepEqual(plays, [set.start, set.loop]);
  pet.setSleep(wake);
  pet.setSleep(wake);
  assert.equal(pet.sleeping, true);
  finish();
  assert.equal(pet.sleeping, false);
  assert.equal(pet.sleepPhase, null);
  assert.deepEqual(plays, [set.start, set.loop, set.end, 'idle_breathe']);
});

test('比熊冻结中收到唤醒：保持暂停，解冻后只起身一次并恢复日常', () => {
  const { pet, plays, paused, finish, daily } = fixture();
  pet.setSleep(sleep);
  finish();
  pet.applyFreeze(true);
  pet.setSleep(wake);
  assert.equal(paused(), true);
  assert.equal(pet.sleeping, true);
  pet.applyFreeze(false);
  pet.setSleep(wake);
  assert.deepEqual(plays, [set.start, set.loop, set.end]);
  finish();
  assert.equal(plays.length, 4);
  daily();
});

test('起身收尾时仍被拖着：接回悬空循环，松手落稳才恢复日常', () => {
  const { pet, finish, looping, daily } = fixture();
  pet.setSleep(sleep);
  finish();
  pet.setSleep(wake);
  pet.onPointerDown({ button: 0, screenX: 220, screenY: 330 });
  pet.onPointerMove({ screenX: 260, screenY: 330 });
  finish();
  assert.equal(pet.anim, 'drag');
  assert.equal(looping(), true);
  pet.onPointerUp();
  assert.equal(pet.anim, 'land');
  finish();
  daily();
});

test('起身收尾时正飞行：等落地，不抢播日常动作', () => {
  const { pet, finish, looping } = fixture();
  pet.setSleep(sleep);
  finish();
  pet.setSleep(wake);
  Object.assign(pet, { throwRef: 1 });
  finish();
  assert.equal(pet.anim, 'drop');
  assert.equal(looping(), true);
});

test('起身时短按：松手后才接回随机动作', () => {
  const { pet, finish, daily } = fixture();
  pet.setSleep(sleep);
  pet.setSleep(wake);
  pet.onPointerDown({ button: 0, screenX: 220, screenY: 330 });
  finish();
  assert.equal(pet.anim, set.end);
  pet.onPointerUp();
  daily();
});

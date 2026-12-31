import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { readAllConfig } from './config.ts';
import { HIT_BOX } from '../shared/constants.ts';

const input = readFileSync(new URL('../../runtime/electron-helper/sprite/input.js', import.meta.url), 'utf8');
const defaultClicks = [
  '点击回应-开心跃动',
  '点击回应-害羞惊讶',
  '点击回应-傲娇生气',
  '点击回应-挠痒咯咯笑',
  '点击回应-元气挥手',
];

type ClickEvent = {
  clientX?: number;
  clientY?: number;
  detail?: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

function fixture(clicks = defaultClicks, isBichon = true) {
  class PetSprite {
    declare onClick: (event: ClickEvent) => void;
    declare updateBichonHitRect: (clipName: string, settled?: boolean) => void;
    declare hitRect: { x: number; y: number; w: number; h: number };
    declare bichonClickRect: { x: number; y: number; w: number; h: number };
    declare bichonBodyRatio: { x: number; y: number; width: number; height: number } | null | undefined;
    declare hit: { style: Record<string, string> };
  }
  const played: string[] = [];
  const requested: string[] = [];
  let sounds = 0;
  let squashes = 0;
  let stops = 0;
  let reveals = 0;
  let nextTimer = 0;
  const timers = new Map<number, () => void>();
  runInNewContext(input, {
    PetSprite,
    S: { pick: (pool: string[]) => pool[0], chooseOpenAction: () => 'reveal' },
    OPEN_TARGET: 'desktop',
    config: {},
    ORIGIN: 'http://localhost',
    isOpenShortcut: (event: ClickEvent) => event.ctrlKey || event.metaKey,
    playClickSound: () => sounds++,
    window: {
      __dshPetDebug: {},
      setTimeout: (callback: () => void) => {
        const id = ++nextTimer;
        timers.set(id, callback);
        return id;
      },
      clearTimeout: (id: number) => timers.delete(id),
      petBridge: { focusDshHost: () => reveals++ },
    },
  });
  const pet = Object.assign(new PetSprite(), {
    isBichon,
    sleeping: false,
    sleepPhase: null as string | null,
    justDragged: false,
    pressScoreFired: false,
    dragState: { active: false, dragging: false },
    animations: { clicks },
    size: 462,
    height: (462 * 9) / 16,
    bottomPad: ((462 * 9) / 16) * ((360 - 330) / 360),
    winOffset: { x: 49, y: 128 },
    hitRect: {
      x: (HIT_BOX.x0 / 640) * 462,
      y: ((462 * 9) / 16) * ((360 - 330) / 360) + (HIT_BOX.y0 / 360) * ((462 * 9) / 16),
      w: ((HIT_BOX.x1 - HIT_BOX.x0) / 640) * 462,
      h: ((HIT_BOX.y1 - HIT_BOX.y0) / 360) * ((462 * 9) / 16),
    },
    hit: { style: {} as Record<string, string> },
    playOnce: (name: string) => played.push(name),
    stopThrow: () => stops++,
    stopMove: () => stops++,
    squashTarget: () => ({}),
    startSquash: () => squashes++,
    postSleepAction: (action: string) => requested.push(action),
    pendingSquash: false,
  });
  const clickAt = (verticalPosition: number, detail = 1, horizontalPosition = 0.5) => {
    pet.onClick({
      clientX: pet.winOffset.x + pet.hitRect.x + pet.hitRect.w * horizontalPosition,
      clientY: pet.winOffset.y + pet.hitRect.y + pet.hitRect.h * verticalPosition,
      detail,
    });
  };
  return {
    pet,
    played,
    requested,
    clickAt,
    runTimer: () => {
      const entry = timers.entries().next();
      if (entry.done) return;
      const [id, callback] = entry.value;
      timers.delete(id);
      callback();
    },
    counts: () => ({ sounds, squashes, stops, reveals }),
  };
}

test('比熊按同一身体命中区选择摸头、点身体和击掌，每次 click 只播放一次', () => {
  const { clickAt, pet, played, counts } = fixture();
  clickAt(0.3);
  clickAt(0.68);
  clickAt(0.9, 1, 0.25);
  clickAt(0.9, 1, 0.5);
  assert.deepEqual(played, ['pet_head', 'tap_body', 'high_five', 'tap_body']);
  assert.equal(pet.pendingSquash, true);
  assert.equal(counts().sounds, 4);
  assert.equal(counts().stops, 8);
});

test('命中框跟随 walk 扩展，回普通动作时保留指针过渡并按原点击分界恢复', () => {
  const { pet, runTimer } = fixture();
  pet.updateBichonHitRect('walk');
  assert.equal(pet.hitRect.x, pet.size * 0.252);
  assert.equal(pet.hitRect.w, pet.size * 0.496);
  assert.equal(pet.hit.style.left, pet.hitRect.x + 'px');
  assert.equal(pet.bichonBodyRatio!.x, 0.252);

  pet.updateBichonHitRect('pet_head');
  assert.equal(pet.hitRect.w, pet.size * 0.496, '走路切换期间延迟收缩命中区域');
  runTimer();
  assert.equal(pet.hitRect.x, pet.size * 0.308);
  assert.equal(pet.hitRect.w, pet.size * 0.384);
  assert.equal(pet.bichonClickRect.x, pet.size * (HIT_BOX.x0 / 640));
  assert.equal(pet.hit.style.left, pet.size * 0.308 + 'px');
});

test('跳跃、开心和成功动作向上扩展命中框，同时保持脚底边界', () => {
  const { pet } = fixture();
  for (const [name, top] of [
    ['double_jump', 0.075],
    ['happy', 0.07],
    ['success', 0.02],
  ] as const) {
    pet.updateBichonHitRect(name);
    assert.equal(pet.bichonBodyRatio?.y, top);
    assert.ok(Math.abs(pet.bichonBodyRatio!.y + pet.bichonBodyRatio!.height - 0.96) < 1e-12);
  }
  pet.updateBichonHitRect('reminder', true);
  assert.equal(pet.bichonBodyRatio?.y, 0.07);
  pet.updateBichonHitRect('chase_tail', true);
  assert.equal(pet.bichonBodyRatio?.x, 0.29);
  pet.updateBichonHitRect('dizzy', true);
  assert.equal(pet.bichonBodyRatio?.y, 0.115);
  assert.ok(Math.abs(pet.bichonBodyRatio!.y + pet.bichonBodyRatio!.height - 0.978) < 1e-12);
  pet.updateBichonHitRect('drop', true);
  assert.ok(Math.abs(pet.bichonBodyRatio!.y + pet.bichonBodyRatio!.height - 0.975) < 1e-12);
});

test('比熊使用 click.detail 为双击与第 3、4、5、6、7 次点击分别响应', () => {
  const { clickAt, played, counts } = fixture();
  for (let detail = 1; detail <= 7; detail++) clickAt(0.3, detail);
  assert.deepEqual(played, ['pet_head', 'double_jump', 'shy', 'happy', 'pout', 'high_five', 'double_jump']);
  assert.equal(counts().sounds, 7);
  clickAt(0.9, 1);
  assert.equal(played.at(-1), 'tap_body');
});

test('主配置把默认实例切成比熊时，readAllConfig 合并出的默认池启用点位反应', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-pet-bichon-clicks-'));
  try {
    const userFile = join(dir, 'main-config.jsonc');
    writeFileSync(userFile, JSON.stringify({ pets: [{ id: 'main', name: '主宠', model: 'bichon' }] }));
    const merged = readAllConfig({
      defaultFile: fileURLToPath(new URL('../../assets/config.jsonc', import.meta.url)),
      userFile,
      petDir: join(dir, 'pet'),
    });
    const petModel = (merged.main.pets as { model?: string }[])[0]?.model;
    const clicks = (merged.main.animations as { clicks: string[] }).clicks;
    assert.equal(petModel, 'bichon');
    assert.deepEqual(clicks, defaultClicks);

    const { clickAt, played } = fixture(clicks, true);
    clickAt(0.3);
    clickAt(0.9, 1, 0.25);
    assert.deepEqual(played, ['pet_head', 'high_five']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('缺少指针坐标的合成点击继续使用原配置池', () => {
  const { pet, played, clickAt } = fixture();
  pet.onClick({});
  clickAt(0.9, 0);
  assert.deepEqual(played, [defaultClicks[0], defaultClicks[0]]);
});

test('用户自定义、单项、空点击池和视频宠物保留原点播语义', () => {
  const custom = fixture(['用户点击动作']);
  custom.clickAt(0.3, 2);
  custom.clickAt(0.9, 5);
  assert.deepEqual(custom.played, ['用户点击动作', '用户点击动作']);

  const empty = fixture([]);
  empty.clickAt(0.3);
  assert.deepEqual(empty.played, []);
  assert.equal(empty.pet.pendingSquash, false);

  const video = fixture(defaultClicks, false);
  video.clickAt(0.3, 2);
  assert.deepEqual(video.played, [defaultClicks[0]]);
});

test('拖拽、抛掷积分点击和呼出宿主快捷键优先，不额外播放点击反馈', () => {
  const { pet, clickAt, played, counts } = fixture();
  pet.dragState.active = true;
  clickAt(0.3);
  pet.dragState.active = false;
  pet.dragState.dragging = true;
  clickAt(0.3);
  pet.dragState.dragging = false;
  pet.justDragged = true;
  clickAt(0.3);
  pet.justDragged = false;
  pet.pressScoreFired = true;
  clickAt(0.3);
  assert.equal(pet.pressScoreFired, false);
  pet.onClick({ ctrlKey: true, detail: 2 });
  pet.onClick({ metaKey: true, detail: 3 });
  assert.deepEqual(played, []);
  assert.equal(counts().sounds, 0);
  assert.equal(counts().reveals, 2);
});

test('斜趴时覆盖耳尖和卷尾，睡稳后释放帽球上方的空白', () => {
  const { pet, runTimer } = fixture();
  pet.updateBichonHitRect('curl_up');
  const sittingTop = pet.hitRect.y;
  pet.updateBichonHitRect('sleep');
  assert.equal(pet.hitRect.y, sittingTop);
  runTimer();
  const { x, y, w } = pet.hitRect;
  assert.ok(x <= 0.283 * pet.size && x + w >= 0.726 * pet.size);
  assert.ok(y > sittingTop && y <= pet.bottomPad + 0.41 * pet.height);
  pet.updateBichonHitRect('wake');
  assert.equal(pet.hitRect.y, sittingTop);
});

test('睡眠点击保持一次唤醒请求与当前帧挤压，不提前播放其他反应', () => {
  const { pet, clickAt, played, requested, counts } = fixture();
  pet.sleeping = true;
  pet.sleepPhase = 'start';
  clickAt(0.3, 2);
  assert.deepEqual(requested, ['wake']);
  assert.deepEqual(played, []);
  assert.equal(pet.sleeping, true);
  assert.equal(counts().sounds, 1);
  assert.equal(counts().squashes, 1);
});

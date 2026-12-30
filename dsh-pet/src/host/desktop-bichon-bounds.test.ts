import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { CANVAS_H, FEET_Y, HIT_BOX } from '../shared/constants.ts';
import { throwSpace, type ThrowSpace } from '../shared/physics.ts';

const script = readFileSync(new URL('../../runtime/electron-helper/sprite.js', import.meta.url), 'utf8');
const area = { x: 0, y: 0, width: 1920, height: 1040 };

interface Sprite {
  halfW: number;
  height: number;
  bottomPad: number;
  throwSpaceOf(): ThrowSpace;
}

// 保留真实构造器的尺寸、左右留白和舞台下移量，只跳过播放、面板与 DOM 初始化。
function spriteAt(size: number, isBichon: boolean): Sprite {
  const SpriteClass = runInNewContext(script + '\nPetSprite', {
    navigator: { platform: 'Win32' },
    BASE: '',
    window: { __dshPetDebug: {} },
    config: {},
    CONFIG: { topInsetRatio: 0 },
    WINDOW_MARGIN_RATIO: 0.5,
    AREAS: [area],
    PANELS: [area],
    S: {
      CANVAS_H,
      FEET_Y,
      HIT_BOX,
      throwSpace,
      bubbleTopMarginPx: () => 0,
      todoPanelTopMarginPx: () => 0,
      notePanelTopMarginPx: () => 0,
    },
  }) as new (pet: { id: string; size: number }) => Sprite;
  const noop = () => {};
  Object.assign(SpriteClass.prototype, {
    isBichon,
    initPlayback: noop,
    initMotion: noop,
    initPanels: noop,
    buildDom: noop,
    bindEvents: noop,
  });
  return new SpriteClass({ id: isBichon ? 'bichon' : 'video', size });
}

for (const size of [160, 200, 240, 462]) {
  // 真实舞台测得最大投影半宽约 0.24503×size，边界还须留出整数落位的余量。
  const halfModel = 0.2451 * size;
  test(`比熊 ${size}px：落定贴左边时模型完整可见`, () => {
    const pet = spriteAt(size, true);
    const { minX } = pet.throwSpaceOf().bounds[0]!;
    const left = Math.round(minX) + pet.halfW - halfModel;
    assert.ok(left >= area.x, `模型左缘 x=${left}`);
  });

  test(`比熊 ${size}px：落定贴右边时模型完整可见`, () => {
    const pet = spriteAt(size, true);
    const { maxX } = pet.throwSpaceOf().bounds[0]!;
    const right = Math.round(maxX) + pet.halfW + halfModel;
    assert.ok(right <= area.x + area.width, `模型右缘 x=${right}`);
  });

  test(`比熊 ${size}px：落地时下移后的画布不越过工作区底边`, () => {
    const pet = spriteAt(size, true);
    const { maxY } = pet.throwSpaceOf().bounds[0]!;
    const bottom = Math.round(maxY) + pet.height + pet.bottomPad;
    assert.ok(bottom <= area.y + area.height + 1, `画布底边 y=${bottom}`);
  });

  test(`视频宠物 ${size}px：仍可让透明留白探出工作区，身体贴边`, () => {
    const { minX, maxX } = spriteAt(size, false).throwSpaceOf().bounds[0]!;
    assert.equal(minX + (size * HIT_BOX.x0) / 640, area.x);
    assert.equal(maxX + (size * HIT_BOX.x1) / 640, area.x + area.width);
  });
}

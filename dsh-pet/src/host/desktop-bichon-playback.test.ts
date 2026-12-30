import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const runtime = new URL('../../runtime/electron-helper/', import.meta.url);
const source = (name: string) => readFileSync(new URL(name, runtime), 'utf8');
const engine = runInNewContext(source('three-loader.js') + '; Pet3D', {
  AbortController,
  ArrayBuffer,
  TextDecoder,
  console,
});

class PetSprite {
  declare playOnce: (name: string, playbackId?: string) => void;
  declare pendingBichon: ((stage: { setPaused: (next: boolean) => void }) => void) | null;
  declare failBichonLoad: (error: unknown, fallbackImage?: { style?: object }) => void;
  declare playback: string | null;
  declare bichonLoadError: Error | null;
  declare bichonManualAction: boolean;
  declare bichonManualRequest: boolean;
  declare bichonWalk: unknown;
  declare applyFreeze: (next: boolean) => void;
  declare bichonCanvas: { style?: object; replaceWith: (image: object) => void };
  declare startSquash: (target: object) => void;
  declare pendingSquash: boolean;
}

async function fixture() {
  const bytes = readFileSync(new URL('bichon.glb', runtime));
  const loader = new engine.GLTFLoader().register(() => ({
    name: 'skipTextures',
    loadTexture: async () => null,
  }));
  const model = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  let frame: (time: number) => void = () => {};
  let now = 0;
  const context = {
    PetSprite,
    queueMicrotask,
    window: { devicePixelRatio: 1 },
    S: { pick: (pool: string[], previous?: string) => pool.find((name) => name !== previous) ?? pool[0] },
    requestAnimationFrame: (callback: typeof frame) => {
      frame = callback;
    },
    Pet3D: {
      ...engine,
      GLTFLoader: class {
        async loadAsync() {
          return model;
        }
      },
      WebGLRenderer: class {
        setPixelRatio() {}
        setClearColor() {}
        setSize() {}
        render() {}
        dispose() {}
      },
    },
  };
  const createStage = runInNewContext(
    source('bichon-stage.js') +
      source('sprite/init.js') +
      source('sprite/playback.js') +
      source('sprite/bichon.js') +
      '; createBichonStage',
    context,
  );
  const stage = await createStage(null, 462, 260);
  const reports: string[][] = [];
  const pet = Object.assign(new PetSprite(), {
    isBichon: true,
    bichonStage: stage,
    pet: { id: 'dog', fixedEnabled: true },
    animations: { drag: [], idle: ['idle_breathe'], clicks: ['high_five'] },
    dragState: { active: false, dragging: false },
    throwRef: null,
    frozen: false,
    sleeping: false,
    workTimer: null,
    renderBubble() {},
    reportPlayback: (...args: string[]) => reports.push(args),
    stopMove() {
      this.bichonWalk = null;
      stage.stopWalk();
    },
    bichonWalk: null,
  });
  function tick(milliseconds: number) {
    now += milliseconds;
    frame(now);
  }
  function advance(seconds: number) {
    const frames = Math.ceil(seconds * 10);
    for (let i = 0; i < frames; i++) tick(100);
  }
  function bonePose() {
    const values: number[] = [];
    model.scene.traverse(
      (node: { isBone?: boolean; position: { toArray(): number[] }; quaternion: { toArray(): number[] } }) => {
        if (node.isBone) values.push(...node.position.toArray(), ...node.quaternion.toArray());
      },
    );
    return values;
  }
  tick(0);
  const action = (name: string) => stage.mixer.clipAction(stage.clips[name]);
  return { pet, stage, reports, advance, action, bonePose };
}

test('原生比熊动作经 playOnce 驱动真实骨架，重复点击重播，结束后恢复日常', async () => {
  const { pet, stage, reports, advance, action, bonePose } = await fixture();
  try {
    pet.playOnce('idle_breathe');
    advance(0.3);
    pet.playOnce('high_five', 'first');
    advance(0.3);
    const raisedPaw = bonePose();
    advance(0.3);
    assert.ok(bonePose().some((value, index) => Math.abs(value - raisedPaw[index]!) > 0.001));
    assert.ok(action('high_five').time > 0.5);
    assert.equal(action('high_five').getEffectiveWeight(), 1);
    pet.playOnce('high_five', 'second');
    assert.equal(action('high_five').time, 0);
    advance(stage.clips.high_five.duration + 0.3);
    await Promise.resolve();
    assert.deepEqual(reports, [
      ['first', 'playing'],
      ['first', 'cancelled', 'superseded'],
      ['second', 'playing'],
      ['second', 'ended'],
    ]);
    assert.equal(pet.bichonWalk, null);
    advance(0.3);
    assert.equal(stage.mixer.stats.actions.inUse, 1);
    assert.equal(action('high_five').getEffectiveWeight(), 0);
  } finally {
    stage.dispose();
  }
});

test('前一个动作结束回调已排队时点选新动作，只回报新动作的真实结束', async () => {
  const { pet, stage, reports, advance, action } = await fixture();
  try {
    pet.playOnce('happy', 'old');
    advance(stage.clips.happy.duration + 0.1);
    // AnimationMixer 的 finished 已触发，队列里的旧回调须服从最新一次点播。
    pet.playOnce('scratch_ear', 'new');
    await Promise.resolve();
    assert.deepEqual(reports, [
      ['old', 'playing'],
      ['old', 'cancelled', 'superseded'],
      ['new', 'playing'],
    ]);
    advance(0.3);
    assert.equal(action('scratch_ear').getEffectiveWeight(), 1);
    advance(stage.clips.scratch_ear.duration + 0.1);
    await Promise.resolve();
    assert.deepEqual(reports.at(-1), ['new', 'ended']);
    assert.equal(reports.filter((report) => report[1] === 'ended').length, 1);
  } finally {
    stage.dispose();
  }
});

test('冻结期间显式点播仍播放并回报结束，随后混合器回到暂停', async () => {
  const { pet, stage, reports, advance } = await fixture();
  try {
    pet.frozen = true;
    stage.setPaused(true);
    pet.playOnce('high_five', 'locked-request');
    assert.deepEqual(reports, [['locked-request', 'playing']]);

    advance(stage.clips.high_five.duration + 0.2);
    await Promise.resolve();
    assert.deepEqual(reports, [
      ['locked-request', 'playing'],
      ['locked-request', 'ended'],
    ]);
    const endedAt = stage.mixer.time;
    advance(0.5);
    assert.equal(stage.mixer.time, endedAt);
  } finally {
    stage.dispose();
  }
});

test('冻结期间本地菜单动作播放一次，结束时恢复锁定', async () => {
  const { pet, stage, advance } = await fixture();
  try {
    pet.frozen = true;
    pet.bichonManualRequest = true;
    stage.setPaused(true);
    pet.playOnce('high_five');

    advance(stage.clips.high_five.duration + 0.2);
    await Promise.resolve();
    assert.equal(stage.mixer.stats.actions.inUse, 1);
    const endedAt = stage.mixer.time;
    assert.equal(pet.bichonManualAction, false);
    advance(0.5);
    assert.equal(stage.mixer.time, endedAt);
  } finally {
    stage.dispose();
  }
});

test('锁在手动菜单动作结束前到期时保留当前演出', async () => {
  const { pet, stage, advance, action } = await fixture();
  try {
    pet.applyFreeze(true);
    pet.bichonManualRequest = true;
    pet.playOnce('high_five');
    advance(0.4);
    const progress = action('high_five').time;
    pet.applyFreeze(false);
    assert.equal(action('high_five').time, progress);
    advance(0.3);
    assert.ok(action('high_five').time > progress);
    advance(stage.clips.high_five.duration);
    await Promise.resolve();
    assert.equal(pet.bichonManualAction, false);
  } finally {
    stage.dispose();
  }
});

test('冻结打断本地动作会清除菜单例外，后续无标记点播仍冻结', async () => {
  const { pet, stage, advance } = await fixture();
  try {
    pet.bichonManualRequest = true;
    pet.playOnce('high_five');
    advance(0.3);
    assert.equal(pet.bichonManualAction, true);

    pet.applyFreeze(true);
    assert.equal(pet.bichonManualAction, false);
    assert.equal(stage.mixer.time > 0, true);
    const frozenAt = stage.mixer.time;
    pet.playOnce('happy');
    advance(0.5);
    assert.equal(stage.mixer.time, frozenAt);
  } finally {
    stage.dispose();
  }
});

test('冻结期间 GLB 尚未就绪的显式点播开始后可完成，自动动作仍保持暂停', async () => {
  const { pet, stage, reports, advance } = await fixture();
  try {
    pet.frozen = true;
    stage.setPaused(true);
    pet.bichonStage = null;
    pet.playOnce('happy', 'loading-request');
    const pending = pet.pendingBichon;
    assert.equal(typeof pending, 'function');
    pet.bichonStage = stage;
    pending!(stage);
    assert.deepEqual(reports, [['loading-request', 'playing']]);
    advance(stage.clips.happy.duration + 0.2);
    await Promise.resolve();
    assert.deepEqual(reports, [
      ['loading-request', 'playing'],
      ['loading-request', 'ended'],
    ]);
    const endedAt = stage.mixer.time;
    pet.playOnce('idle_breathe');
    advance(0.5);
    assert.equal(stage.mixer.time, endedAt);
    assert.equal(reports.filter((report) => report[1] === 'ended').length, 1);
  } finally {
    stage.dispose();
  }
});

test('冻结期间自动动作保持暂停，且用户点击动作阻止日常状态抢播', async () => {
  const { pet, stage, advance } = await fixture();
  try {
    pet.frozen = true;
    stage.setPaused(true);
    pet.playOnce('idle_breathe');
    const pausedAt = stage.mixer.time;
    advance(0.5);
    assert.equal(stage.mixer.time, pausedAt);

    pet.frozen = false;
    pet.bichonManualRequest = true;
    pet.playOnce('high_five');
    const canReact = (pet as unknown as { bichonCanReact: () => boolean }).bichonCanReact();
    assert.equal(canReact, false);
    advance(stage.clips.high_five.duration + 0.2);
    await Promise.resolve();
    assert.equal(pet.bichonManualAction, false);
  } finally {
    stage.dispose();
  }
});

test('GLB 加载失败会完成失败回执并清空 pending，后续请求不会重新挂起', async () => {
  const { pet, stage, reports } = await fixture();
  try {
    pet.bichonStage = null;
    pet.playOnce('high_five', 'loading-request');
    assert.equal(typeof pet.pendingBichon, 'function');
    pet.failBichonLoad(new Error('GLB unavailable'));
    assert.deepEqual(reports, [['loading-request', 'failed', 'stage-load']]);
    assert.equal(pet.pendingBichon, null);
    assert.equal(pet.playback, null);
    assert.ok(pet.bichonLoadError);

    pet.playOnce('happy', 'after-load-failure');
    assert.deepEqual(reports.at(-1), ['after-load-failure', 'failed', 'stage-load']);
    assert.equal(pet.pendingBichon, null);
  } finally {
    stage.dispose();
  }
});

test('GLB 降级静态图在加载中和后续点击时仍有轻微按压反馈', async () => {
  const { pet, stage } = await fixture();
  try {
    const squashed: object[] = [];
    const fallbackImage = { style: {} };
    pet.bichonCanvas = {
      replaceWith(image: object) {
        assert.equal(image, fallbackImage);
      },
    };
    pet.startSquash = (target: object) => squashed.push(target);
    pet.playOnce('high_five', 'pending-click');
    pet.pendingSquash = true;
    pet.failBichonLoad(new Error('GLB unavailable'), fallbackImage);
    assert.deepEqual(squashed, [fallbackImage]);
    assert.equal(pet.pendingSquash, false);

    pet.pendingSquash = true;
    pet.playOnce('pet_head');
    assert.deepEqual(squashed, [fallbackImage, fallbackImage]);
  } finally {
    stage.dispose();
  }
});

test('stage.play 连续失败最多尝试一次空闲恢复，不递归或留下交互锁', async () => {
  const { pet, stage, reports } = await fixture();
  try {
    let starts = 0;
    stage.play = () => {
      starts++;
      return false;
    };
    pet.bichonManualRequest = true;
    pet.playOnce('high_five', 'unavailable-clip');
    assert.equal(starts, 2);
    assert.deepEqual(reports, [['unavailable-clip', 'failed', 'unknown-animation']]);
    assert.equal(pet.bichonManualAction, false);
    assert.equal(pet.bichonWalk, null);
  } finally {
    stage.dispose();
  }
});

test('其他自动动作覆盖手动动作时会释放来源标记', async () => {
  const { pet, stage } = await fixture();
  try {
    pet.bichonManualRequest = true;
    pet.playOnce('high_five');
    assert.equal(pet.bichonManualAction, true);
    pet.playOnce('idle_breathe');
    assert.equal(pet.bichonManualRequest, false);
    assert.equal(pet.bichonManualAction, false);
  } finally {
    stage.dispose();
  }
});

/** 用桌宠自带的 GLTFLoader 和 AnimationMixer 推进真实骨架；不创建窗口或 WebGL 上下文。 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const dir = new URL('../../runtime/electron-helper/', import.meta.url);
const source = (name: string) => readFileSync(new URL(name, dir), 'utf8');
const engine = runInNewContext(source('three-loader.js') + '; Pet3D', {
  AbortController,
  ArrayBuffer,
  TextDecoder,
  console,
});

async function setup() {
  const bytes = readFileSync(new URL('bichon.glb', dir));
  const loader = new engine.GLTFLoader().register(() => ({
    name: 'skipTextures',
    loadTexture: async () => null,
  }));
  const gltf = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  let frame: (t: number) => void;
  let now = 0;
  const create = runInNewContext(source('bichon-stage.js') + '; createBichonStage', {
    window: { devicePixelRatio: 1 },
    queueMicrotask,
    requestAnimationFrame: (callback: typeof frame) => {
      frame = callback;
    },
    Pet3D: {
      ...engine,
      GLTFLoader: class {
        async loadAsync() {
          return gltf;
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
  });
  const stage = await create(null, 462, 260);
  function tick(ms: number) {
    now += ms;
    frame(now);
  }
  tick(0);
  const action = (name: string) => stage.mixer.clipAction(stage.clips[name]);
  return { stage, action, tick, model: gltf.scene };
}

test('连续抓取、抛下和落地从当前混合权重接续，不把上一段瞬间拉满', async () => {
  const { stage, action, tick } = await setup();
  stage.play('idle_breathe', false);
  tick(60);
  stage.play('drag', false);
  tick(30);
  const weight = () => action('drag').getEffectiveWeight();
  assert.ok(weight() > 0 && weight() < 0.3);
  for (const clip of ['drop', 'land', 'drag', 'drop', 'land']) {
    const before = weight();
    stage.play(clip, clip === 'land');
    tick(1);
    assert.ok(Math.abs(weight() - before) < 0.03, clip + ': ' + before + ' → ' + weight());
    tick(20);
  }
  for (let i = 0; i < 4; i++) tick(60);
  assert.equal(action('land').getEffectiveWeight(), 1);
  assert.equal(stage.mixer.stats.actions.inUse, 1);
  stage.dispose();
});

test('趴到一半被叫醒：从当前姿势反向起身，无陈旧回调', async () => {
  const { stage, action, tick } = await setup();
  const ended: string[] = [];
  stage.play('睡觉-开始', true, () => ended.push('start'));
  for (let i = 0; i < 9; i++) tick(100);
  const progress = action('curl_up').time / stage.clips.curl_up.duration;
  stage.play('睡觉-起来', true, () => ended.push('end'));
  assert.ok(Math.abs(action('wake').time / stage.clips.wake.duration - (1 - progress)) < 0.001);
  stage.setPaused(true);
  for (let i = 0; i < 8; i++) tick(100);
  await Promise.resolve();
  assert.deepEqual(ended, []);
  stage.setPaused(false);
  for (let i = 0; i < 7; i++) tick(100);
  await Promise.resolve();
  assert.deepEqual(ended, ['end']);
  stage.dispose();
});

test('反向目标还在淡出时连续换动作，仍从完整混合姿势开始', async () => {
  const { stage, action, tick } = await setup();
  stage.play('curl_up', true);
  tick(60);
  stage.play('drag', false);
  tick(60);
  stage.play('wake', true);
  tick(50);
  stage.play('curl_up', true);
  stage.play('sleep', false);
  tick(1);
  assert.ok(action('sleep').getEffectiveWeight() < 0.01);
  for (let i = 0; i < 4; i++) tick(60);
  assert.equal(stage.mixer.stats.actions.inUse, 1);
  assert.equal(action('curl_up').getEffectiveWeight(), 0);
  stage.dispose();
});

const FEET = ['paw_L', 'paw_R', 'foot_L', 'foot_R'] as const;
const JOINTS = ['forearm_L', 'forearm_R', 'shin_L', 'shin_R'] as const;
type FootName = (typeof FEET)[number];
type Foot = { x: number; y: number; z: number; width: number; screenX: number };
type Pose = { feet: Record<FootName, Foot>; joints: number[]; stand: number };

function footVertices(body: any) {
  const bones: any[] = body.skeleton.bones;
  const skin = body.geometry.attributes;
  const vertices = Object.fromEntries(FEET.map((foot) => [foot, [] as number[]])) as Record<FootName, number[]>;
  for (let i = 0; i < skin.position.count; i++) {
    for (let part = 0; part < 4; part++) {
      const foot = bones[skin.skinIndex.array[i * 4 + part]].name as FootName;
      if (vertices[foot] && skin.skinWeight.array[i * 4 + part] > 0.5) vertices[foot].push(i);
    }
  }
  return vertices;
}

test('斜趴呼吸时脸颊靠在两只前爪上，肩背在头后可见', async () => {
  const { stage, tick, model } = await setup();
  const body = model.getObjectByName('Seated_body');
  const face = model.getObjectByName('Cloud_coat');
  const paws = footVertices(body);
  const point = new engine.Vector3();
  stage.play('睡觉-循环', false);
  for (let step = 0; step <= 60; step++) {
    tick(step ? (stage.clips.sleep.duration * 1000) / 60 : 0);
    if (step % 15 !== 0) continue;
    model.updateMatrixWorld(true);
    // 取实际蒙皮下缘，按水平距离比较掌面，避免把远处的前腿当作支撑。
    const chin: { x: number; y: number; z: number }[] = [];
    for (let i = 0; i < face.geometry.attributes.position.count; i++) {
      face.getVertexPosition(i, point);
      if (point.y < 0.09) chin.push(point.clone());
    }
    for (const paw of ['paw_L', 'paw_R'] as const) {
      let contacts = 0;
      let floor = Infinity;
      for (const index of paws[paw]) {
        body.getVertexPosition(index, point);
        floor = Math.min(floor, point.y);
        if (point.y < 0.06) continue;
        if (chin.some((p) => p.y <= point.y && Math.hypot(p.x - point.x, p.z - point.z) < 0.012)) contacts++;
      }
      assert.ok(contacts > 15, paw + ' 托住脸颊的面积不足');
      assert.ok(Math.abs(floor) < 0.002, paw + ' 未贴地');
    }
    const head = model.getObjectByName('head').getWorldPosition(point).x;
    const hips = model.getObjectByName('hips').getWorldPosition(point).x;
    assert.ok(Math.abs(hips - head) > 0.14, '头部遮住了整个躯干');
  }
  stage.dispose();
});

async function sampleWalk(name: 'walk' | 'return_home') {
  const { stage, tick, model } = await setup();
  const body = model.getObjectByName('Seated_body');
  assert.ok(body?.isSkinnedMesh, '缺少躯干蒙皮');
  const vertices = footVertices(body);
  const bones: any[] = body.skeleton.bones;
  const joints = JOINTS.map((name) => bones.find((bone) => bone.name === name));
  const rest = joints.map((bone) => bone.quaternion.clone());
  const stand = body.morphTargetDictionary?.stand;
  assert.notEqual(stand, undefined, '缺少站姿形变');
  const deformation = body.geometry.morphAttributes.position[stand];
  let standVertex = 0;
  for (let i = 0; i < deformation.count; i++) {
    if (Math.abs(deformation.getY(i)) > Math.abs(deformation.getY(standVertex))) standVertex = i;
  }
  const point = new engine.Vector3();
  stage.play(name, false);
  const poses: Pose[] = [];
  for (let step = 0; step <= 48; step++) {
    if (step) tick((stage.clips[name].duration * 1000) / 48);
    model.updateMatrixWorld(true);
    const feet = {} as Pose['feet'];
    for (const foot of FEET) {
      const samples = vertices[foot].map((i) => body.getVertexPosition(i, new engine.Vector3()));
      const x = samples.reduce((sum, p) => sum + p.x, 0) / samples.length;
      const z = samples.reduce((sum, p) => sum + p.z, 0) / samples.length;
      const y = Math.min(...samples.map((p) => p.y));
      const width = Math.max(...samples.map((p) => p.x)) - Math.min(...samples.map((p) => p.x));
      feet[foot] = { x, y, z, width, screenX: body.localToWorld(point.set(x, y, z)).x };
    }
    const shaped = body.getVertexPosition(standVertex, new engine.Vector3());
    const weight = body.morphTargetInfluences[stand];
    body.morphTargetInfluences[stand] = 0;
    const displacement = shaped.distanceTo(body.getVertexPosition(standVertex, point));
    body.morphTargetInfluences[stand] = weight;
    const angles = joints.map((bone, i) => {
      const relative = rest[i].clone().invert().multiply(bone.quaternion);
      return 2 * Math.atan2(relative.x, relative.w);
    });
    poses.push({ feet, stand: displacement, joints: angles });
  }
  return { stage, poses };
}

test('行走与返程的四足蒙皮保持支撑、交替、站姿形变与前后分离', async () => {
  for (const name of ['walk', 'return_home'] as const) {
    const { stage, poses } = await sampleWalk(name);
    const ground = Math.min(...poses.flatMap(({ feet }) => FEET.map((foot) => feet[foot].y)));
    const tolerance = poses[0].feet.paw_L.width * 0.05;
    for (const foot of FEET) {
      const values = poses.map(({ feet }) => feet[foot]);
      const heights = values.map((p) => p.y),
        strides = values.map((p) => p.z);
      assert.ok(Math.min(...heights) <= ground + tolerance, name + ' ' + foot + ' 未触地');
      assert.ok(Math.max(...heights) - ground > values[0].width * 0.25, name + ' ' + foot + ' 抬脚不足');
      assert.ok(Math.max(...strides) - Math.min(...strides) > values[0].width * 0.65, name + ' ' + foot + ' 步幅不足');
    }
    for (const { feet } of poses) {
      assert.ok(FEET.filter((foot) => feet[foot].y <= ground + tolerance).length >= 2, name + ' 地面支撑不足');
    }
    const lifts = (a: FootName, b: FootName) =>
      poses.some(({ feet }) => feet[a].y > ground + tolerance * 4 && feet[b].y <= ground + tolerance);
    assert.ok(lifts('paw_L', 'paw_R') && lifts('paw_R', 'paw_L'), name + ' 前脚未交替');
    assert.ok(lifts('foot_L', 'foot_R') && lifts('foot_R', 'foot_L'), name + ' 后脚未交替');
    const visible = poses.filter(
      ({ feet }) =>
        Math.abs((feet.paw_L.screenX + feet.paw_R.screenX - feet.foot_L.screenX - feet.foot_R.screenX) / 2) > 0.18,
    );
    assert.ok(visible.length >= poses.length / 2, name + ' 前后脚投影间距不足');
    assert.ok(poses.filter((p) => p.stand > tolerance * 2).length >= poses.length / 2, name + ' 未体现站姿躯干形变');
    assert.ok(
      poses.every(({ feet }) => Math.abs(feet.foot_L.x - feet.foot_R.x) > feet.foot_L.width),
      '后脚重叠',
    );
    for (let i = 0; i < JOINTS.length; i++) {
      const angles = poses.map(({ joints }) => joints[i]);
      assert.ok(Math.max(...angles) - Math.min(...angles) > 0.08, name + ' ' + JOINTS[i] + ' 未屈伸');
    }
    stage.dispose();
  }
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const model = readFileSync(new URL('../../runtime/electron-helper/bichon.glb', import.meta.url));
const jsonEnd = 20 + model.readUInt32LE(12);
const gltf: {
  nodes: { name: string; mesh?: number; weights?: number[] }[];
  meshes: { weights?: number[] }[];
  animations: {
    name: string;
    channels: { sampler: number; target: { node: number; path: string } }[];
    samplers: { output: number; interpolation?: string }[];
  }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
} = JSON.parse(model.toString('utf8', 20, jsonEnd));

/** 读取 GLB 内嵌 BIN 中的浮点关键帧。只看骨骼变换及鼻泡的单个形态权重。 */
function tracks(name: string) {
  const clip = gltf.animations.find((a) => a.name === name);
  assert.ok(clip, `缺少动作 ${name}`);
  const result = new Map<string, number[][]>();
  for (const { sampler, target } of clip.channels) {
    const node = gltf.nodes[target.node].name;
    if (target.path === 'weights' && node !== 'Bubble') continue;
    const { output, interpolation } = clip.samplers[sampler];
    assert.notEqual(interpolation, 'CUBICSPLINE', '带切线的采样需要单独解码');
    const a = gltf.accessors[output];
    const view = gltf.bufferViews[a.bufferView];
    const width = target.path === 'rotation' ? 4 : target.path === 'weights' ? 1 : 3;
    assert.equal(a.type, width === 1 ? 'SCALAR' : `VEC${width}`);
    assert.equal(a.componentType, 5126); // glTF FLOAT
    const start = jsonEnd + 8 + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const frames = Array.from({ length: a.count }, (_, i) => {
      const offset = start + i * (view.byteStride ?? width * 4);
      return Array.from({ length: width }, (_, j) => model.readFloatLE(offset + j * 4));
    });
    result.set(`${node}.${target.path}`, frames);
  }
  return result;
}

const down = tracks('curl_up');
const sleep = tracks('sleep');
const wake = tracks('wake');

function required(clip: Map<string, number[][]>, key: string) {
  const frames = clip.get(key);
  assert.ok(frames?.length, `缺少关键帧：${key}`);
  return frames;
}

test('趴下、睡眠循环、起身及回到初始姿态时骨骼连续', () => {
  for (const key of new Set([...down.keys(), ...sleep.keys(), ...wake.keys()])) {
    if (key.endsWith('.weights')) continue;
    const a = required(down, key);
    const b = required(sleep, key);
    const c = required(wake, key);
    const join = (from: number[], to: number[], label: string) => {
      // q 与 -q 表示同一个旋转。
      const close = (sign: number) => from.every((v, i) => Math.abs(v - sign * to[i]) < 1e-5);
      assert.ok(close(1) || (key.endsWith('.rotation') && close(-1)), `${label}: ${key}`);
    };
    join(a.at(-1)!, b[0], '入睡');
    join(b.at(-1)!, b[0], '循环');
    join(b.at(-1)!, c[0], '起身');
    join(c.at(-1)!, a[0], '复位');
  }
});

test('睡眠时胸颈下沉、向前伸展，胸背有轻微呼吸', () => {
  for (const bone of ['chest', 'neck']) {
    const key = `${bone}.translation`;
    const [, y, z] = required(down, key)[0];
    for (const [, low, forward] of required(sleep, key)) {
      assert.ok(low < y - 0.03 && forward > z + 0.02, `${bone} 没有趴下`);
    }
  }
  const heights = required(sleep, 'spine.translation').map(([, y]) => y);
  const amplitude = Math.max(...heights) - Math.min(...heights);
  assert.ok(amplitude > 0.001 && amplitude < 0.01, `呼吸起伏异常：${amplitude}`);
});

test('趴下和起身时允许转向但不侧倒，睡眠时根骨停在原地', () => {
  for (const clip of [down, sleep, wake]) {
    for (const [x, , z] of required(clip, 'root.rotation')) {
      // 四元数旋转后的局部上方向与世界上方向夹角不超过 10°。
      assert.ok(1 - 2 * (x * x + z * z) > Math.cos(Math.PI / 18), '根骨倾斜过大');
    }
  }
  const positions = required(sleep, 'root.translation');
  for (const p of positions) {
    assert.ok(Math.hypot(...p) < 0.03, `根骨离开原点过远：${p}`);
    assert.ok(p.every((v, i) => Math.abs(v - positions[0][i]) < 1e-5), '睡眠中漂移');
  }
});

test('睡眠全程不显示鼻泡', () => {
  const bubble = gltf.nodes.find((n) => n.name === 'Bubble');
  if (!bubble) return;
  const weights = bubble.weights ?? (bubble.mesh == null ? [] : gltf.meshes[bubble.mesh].weights ?? []);
  assert.ok(weights.every((w) => w === 0), '鼻泡默认可见');
  for (const clip of [down, sleep, wake]) {
    assert.ok(clip.get('Bubble.weights')?.every(([w]) => w === 0) ?? true, '动作激活了鼻泡');
  }
});

test('桌面和运行时镜像使用同一份比熊模型', () => {
  const mirror = readFileSync(new URL('../../runtime/bichon/bichon.glb', import.meta.url));
  assert.ok(model.equals(mirror), '比熊模型未同步');
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const layoutSource = await readFile(resolve(root, 'src/client/prism/roof-layout.ts'), 'utf8');
const { roofLayout } = new Function(
  stripTypeScriptTypes(layoutSource, { mode: 'strip' }).replace(/^export /gm, '') +
    '\nreturn { roofLayout };',
)();

test('the full input rim is a single walkable surface', () => {
  const plan = roofLayout(712, 'quad-minis');
  assert.equal(plan.width, 712);
  assert.equal(plan.scale, 1);
  assert.equal(plan.homes.length, 7);
  assert.ok(plan.homes[0] < 102 && plan.homes[1] < 208);
  assert.ok(plan.homes.at(-1) > 600);
});

test('a narrow composer scales the group only enough to fit the sprites', () => {
  const plan = roofLayout(280, 'quad-minis');
  assert.equal(plan.width, 318);
  assert.equal(plan.scale, 280 / 318);
  assert.equal(roofLayout(320, 'quad-minis').scale, 1);
});

test('all rosters keep the full card width in both directions', () => {
  for (const width of [280, 320, 375, 530, 712, 952]) {
    for (const roster of ['r:c1', 'r:k1', 'r:w1', 'r:d1', 'crab', 'minis', 'quad', 'quad-minis']) {
      const plan = roofLayout(width, roster);
      assert.ok(Math.abs(plan.width * plan.scale - width) < 1e-6 && plan.scale > 0 && plan.scale <= 1);
      for (const x of plan.homes) assert.ok(x - 23 >= 0 && x + 23 <= plan.width);
    }
  }
});

const source = await readFile(resolve(root, 'src/client/prism/preferences.ts'), 'utf8');
const { readPrismPreferences, createPrismPreferenceStore, campForModel } = new Function(
  stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^export /gm, '') +
    '\nreturn { readPrismPreferences, createPrismPreferenceStore, campForModel };',
)();

test('pixel companions are opt-in and malformed preferences cannot enable them', () => {
  assert.deepEqual(readPrismPreferences(), { enabled: false, roster: 'crab', reducedMotion: false });
  assert.equal(readPrismPreferences({ getItem: () => 'not-json' }).enabled, false);
  assert.equal(readPrismPreferences({ getItem: () => '{"enabled":"yes"}' }).enabled, false);
});

test('preference updates persist under dsh-pet and notify once', () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  const store = createPrismPreferenceStore(storage);
  let calls = 0;
  const unsubscribe = store.subscribe(() => calls++);
  store.patch({ enabled: true, roster: 'quad-minis' });
  assert.equal(store.get().enabled, true);
  assert.equal(store.get().roster, 'quad-minis');
  assert.match(values.get('dsh-pet:pixel-companions:v1'), /quad-minis/);
  assert.equal(calls, 1);
  store.patch({ roster: 'invalid' });
  assert.equal(store.get().roster, 'quad-minis');
  unsubscribe();
  store.patch({ enabled: false });
  assert.equal(calls, 2);
});

test('model family mapping preserves Prism camp behavior', () => {
  assert.equal(campForModel({ provider: 'deepseek', model: 'v4' }), 'deepseek');
  assert.equal(campForModel({ provider: 'anthropic', model: 'claude' }), 'claude');
  assert.equal(campForModel({ provider: 'openai', model: 'gpt' }), 'gpt');
  assert.equal(campForModel(), 'gemini');
});

test('integrated client retains original pet and registers only mascot additions', async () => {
  const client = await readFile(resolve(root, 'lib/client.js'), 'utf8');
  assert.equal((client.match(/pet-prism-companions/g) || []).length, 1);
  assert.ok(client.includes('id: "pet"'));
  assert.ok(client.includes('id: "baifan"'));
  assert.ok(client.includes('mountDualMascotStage'));
  assert.ok(client.includes('styleScope: ".dsh-pet-prism-stage"'));
  assert.ok(client.includes('dsh-pet:prism:'));
  const roof = client.match(/\.dsh-pet-prism-roof\{([^}]+)\}/)?.[1] ?? '';
  const stage = client.match(/^\.dsh-pet-prism-stage\{([^}]+)\}/m)?.[1] ?? '';
  assert.ok(/(?:^|;)height:0(?:;|$)/.test(roof), 'roof must not take layout height');
  assert.ok(!/(?:^|;)margin:0 0 -/.test(roof), 'roof must not use a negative bottom margin');
  assert.ok(stage.includes('bottom:-3px') && stage.includes('height:84px'), 'only the 3px contact shadow extends past the rim');
  assert.ok(!client.includes('dsh-prism-surface'));
  assert.ok(!client.includes('/api/dsh-prism/'));
  assert.ok(!client.includes('PrismVendor'));
  const rig = await readFile(resolve(root, 'src/client/prism/vendor/dual-mascot-rig.js'), 'utf8');
  assert.ok(rig.includes('options.externalBond ?'));
  const first = await readFile(resolve(root, 'lib/client.js'), 'utf8');
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [
    resolve(root, 'node_modules/tsdown/bin/tsdown.js'), '--config', 'tsdown.prism.config.mjs',
  ], { cwd: root, stdio: 'pipe' });
  assert.equal(await readFile(resolve(root, 'lib/client.js'), 'utf8'), first, 'rebuild must be deterministic');
});

test('client module activates with original pet and the mascot-only stage', async () => {
  const client = await readFile(resolve(root, 'lib/client.js'), 'utf8');
  const registered = [];
  const ctx = {
    effect: (callback) => { try { callback(); } catch {} return () => {}; },
    provide: () => {},
    get: () => undefined,
    locale: { register: () => () => {}, bind: () => (key) => key },
    slots: {
      inject: (name, callback) => { for (const item of callback()) if (item?.then) item.catch(() => {}); },
      register: (options, component) => { registered.push({ options, component }); return () => {}; },
    },
  };
  const window = {
    __ModuleLoader__: { load: ({ factory }) => { window.module = factory((id) => {
      if (id === 'react') return {};
      if (id === 'react/jsx-runtime') return { jsx: () => ({}) };
      throw new Error(`Unexpected external module: ${id}`);
    }); } },
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  new Function('window', client)(window);
  window.module.apply(ctx);
  assert.ok(registered.some(({ options }) => options.id === 'pet-prism-companions'));
  assert.ok(registered.some(({ options }) => options.id === 'pet'));
  assert.ok(registered.some(({ options }) => options.id === 'pet-config'));
  assert.ok(!registered.some(({ options }) => String(options.id).includes('dock')));
});

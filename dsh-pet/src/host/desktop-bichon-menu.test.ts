import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

type SelectedAction = { name: string; playbackId: string | null };

const helper = new URL('../../runtime/electron-helper/', import.meta.url);
const source = (name: string) => readFileSync(new URL(name, helper), 'utf8');
const glb = readFileSync(new URL('bichon.glb', helper));
const jsonEnd = 20 + glb.readUInt32LE(12);
const clips = new Set(
  (
    JSON.parse(glb.toString('utf8', 20, jsonEnd)) as {
      animations: { name: string }[];
    }
  ).animations.map((clip) => clip.name),
);

test('比熊菜单按真实 GLB 动作构建并派发，保留可确认的自定义类别与一级筛选', async () => {
  let mounted: any;
  const context = createContext({ console, window: { __dshPetDebug: {} } });
  runInContext(source('shared-core.js'), context);
  const S = context.PetShared;
  S.fetchBalanceProviders = async () => null;
  S.mountContextMenu = (options: any) => {
    mounted = options;
    return { close: () => options.onClose() };
  };
  Object.assign(context, {
    S,
    BASE: '',
    OPEN_TARGET: 'web',
    OPEN_SHORTCUT_HINT: '',
    config: {},
    BALANCE_URL: '',
    ENVIRONMENT_URL: '',
    WHISPER_URL: '',
    PetSprite: class {},
  });
  runInContext(source('sprite/menu.js'), context);

  const createPet = (isBichon: boolean, categories: any[] = [], menu: string[] = []) =>
    Object.assign(new context.PetSprite(), {
      isBichon,
      pet: {
        id: isBichon ? 'bichon' : 'other',
        model: isBichon ? 'bichon' : 'other',
        menu,
      },
      animations: {
        idle: ['idle'],
        turn: [],
        drag: [],
        clicks: [],
        moves: { actions: [] },
        categories,
        events: {},
        sleep: ['sleep-set'],
      },
      menuItems: [],
      dragState: { active: false, dragging: false },
      sleeping: false,
      frozen: false,
      facing: 'left',
      bichonWalk: null as { advance: () => void } | null,
      stoppedWalk: false,
      lastPlay: null as SelectedAction | null,
      lastMove: null as SelectedAction | null,
      stopThrow() {},
      stopMove() {
        if (this.bichonWalk) this.stoppedWalk = true;
        this.bichonWalk = null;
      },
      setInteractive() {},
      syncInputBusy() {},
      syncInputRegions() {},
      inputBusy() {
        return false;
      },
      visibleClampRect() {
        return { x: 0, y: 0, w: 800, h: 600 };
      },
      playOnce(name: string, playbackId: string | null) {
        this.lastPlay = { name, playbackId };
      },
      tryMove(name: string, playbackId: string | null) {
        this.lastMove = { name, playbackId };
        return name;
      },
    });
  const open = async (pet: any) => {
    await pet.openContextMenu(80, 80);
    return mounted.tree;
  };

  const customCategories = [
    { id: '小动作', actions: ['hover'] },
    { id: '原创玩法', actions: ['hover', 'return_home', 'walk', 'unknown'] },
  ];
  const bichon = createPet(true, customCategories);
  const tree = await open(bichon);
  const actions = tree.find((node: any) => node.id === 'anim');
  assert.deepEqual(
    Array.from(actions.children, (group: any) => group.label),
    ['移动', '日常', '互动', '表情', '状态', '小动作', '原创玩法'],
  );
  const selected = Array.from(actions.children).flatMap((group: any) =>
    Array.from(group.children, (leaf: any) => leaf.anim),
  );
  assert.equal(new Set(selected).size, selected.length, '同一 GLB 片段只能在动作树中出现一次');
  for (const clip of selected) assert.ok(clips.has(clip), '动作必须是 GLB 片段：' + clip);
  assert.deepEqual(
    Array.from(actions.children.find((group: any) => group.label === '表情').children, (leaf: any) => leaf.anim),
    ['happy', 'shy', 'pout', 'sleepy', 'sad'],
  );
  for (const clip of ['chase_tail', 'lick_nose', 'sneeze']) assert.ok(selected.includes(clip));
  assert.deepEqual(
    Array.from(actions.children.at(-1).children, (leaf: any) => leaf.anim),
    ['return_home'],
  );

  bichon.bichonWalk = { advance() {} };
  mounted.onClose();
  mounted.onAction({ label: '散步', anim: 'walk' });
  assert.equal(bichon.stoppedWalk, true, '手动散步应接管当前漫游');
  assert.deepEqual(bichon.lastMove, { name: 'walk', playbackId: null });
  await open(bichon);
  mounted.onAction({ label: '挥爪', anim: 'paw_wave' });
  assert.deepEqual(bichon.lastPlay, { name: 'paw_wave', playbackId: null });

  const other = createPet(false, [{ id: '传统分类', actions: ['用户自定义动画'] }]);
  const otherTree = await open(other);
  const otherActions = otherTree.find((node: any) => node.id === 'anim');
  assert.ok(otherActions.children.some((group: any) => group.label === '传统分类'));
  mounted.onAction({ label: '用户自定义动画', anim: '用户自定义动画' });
  assert.deepEqual(other.lastPlay, {
    name: '用户自定义动画',
    playbackId: null,
  });

  const configured = createPet(true, customCategories, ['anim', 'sleep', 'home']);
  const configuredTree = await open(configured);
  assert.deepEqual(
    Array.from(configuredTree, (node: any) => node.action ?? node.id),
    ['anim', 'sleep', 'home'],
  );
});

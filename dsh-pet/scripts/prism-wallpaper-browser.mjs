// Browser integration checks use local Wallpaper Engine bundles; the DSH shell is mocked.
// Only the DSH shell and HTTP responses are simulated. No running desktop is needed.
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const root = join(import.meta.dirname, '..');
const requestedSource = process.env.DSH_WALLPAPER_SOURCE;
if (requestedSource && !isAbsolute(requestedSource)) {
  throw new Error('DSH_WALLPAPER_SOURCE must be an absolute source directory.');
}
const sourceRoot = requestedSource ? resolve(requestedSource) : join(root, '..', 'dsh-plugin-wallpaper-engine-source');
const configuredPackages = process.env.DSH_WALLPAPER_NODE_MODULES;
const fallbackPackages = configuredPackages || join(homedir(), '.dsh/profiles/desktop/node_modules');
const sourceReady = (await Promise.all([
  'lib/client.js', 'packages/seasonal/lib/client.seasonal.js', 'packages/composer-mascots/lib/client.composer-mascots.js',
  'packages/seasonal/assets/props/winter-snowman.webp', 'packages/seasonal/assets/props/christmas-tree.webp',
  'packages/composer-mascots/assets/catalog.json',
].map(file => fileExists(join(sourceRoot, file))))).every(Boolean);
assert.ok(!requestedSource || sourceReady, 'DSH_WALLPAPER_SOURCE must contain the host, seasonal and mascot browser bundles.');
const useSource = Boolean(requestedSource) || (!configuredPackages && sourceReady);
const wallpaper = useSource ? sourceRoot : join(fallbackPackages, 'dsh-plugin-wallpaper-engine');
const seasonal = useSource ? join(sourceRoot, 'packages/seasonal') : wallpaper + '-seasonal';
const mascots = useSource ? join(sourceRoot, 'packages/composer-mascots') : wallpaper + '-composer-mascots';
const [host, mascotBundle] = await Promise.all([
  readFile(join(wallpaper, 'lib/client.js'), 'utf8'),
  readFile(join(mascots, 'lib/client.composer-mascots.js'), 'utf8'),
]);
const seasonalClient = join(seasonal, 'lib/client.seasonal.js');
const seasonalBundle = await fileExists(seasonalClient) ? await readFile(seasonalClient, 'utf8') : null;
const pet = await readFile(join(root, 'lib/client.js'), 'utf8');
const catalog = JSON.parse(await readFile(join(mascots, 'assets/catalog.json'), 'utf8'));
for (const entry of catalog.mascots) {
  entry.hasAtlas = true;
  entry.hasSeasonalAtlas = Boolean(entry.seasonalAtlasFile);
}

const selected = process.env.DSH_WALLPAPER_HARNESS_ID;
const browser = await chromium.launch();
try {
  for (const id of selected ? [selected] : ['gpt', 'deepseek']) await checkMascot(id);
  if (seasonalBundle) {
    await checkSeasonalDragInteraction(selected || 'gpt', 'winter-snowman', 'season:winter');
    await checkSeasonalDragInteraction(selected || 'gpt', 'christmas-tree', 'festival:christmas');
  }
  await checkZeroClickIdleLife();
  await checkMascotSharedLayer();
  if (useSource || mascotBundle.includes('MASCOT_PICKER_MAX_SELECTION')) await checkMascotSelection();
  if (useSource) await checkMascotDragCancellation();
  if (useSource) await checkMascotPeerInteractions();
} finally {
  await browser.close();
}

async function openFixture(overrideHarnessId, previewOverride = null, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 } });
  page.setDefaultTimeout(5000);
  if (options.simulated) await page.clock.install({ time: new Date('2026-12-26T11:00:00') });
  if (options.persistedPreferences) {
    await page.addInitScript((preferences) => {
      localStorage.setItem('dsh-pet:pixel-companions:v1', JSON.stringify(preferences));
    }, options.persistedPreferences);
  }
  const errors = [];
  const writes = [];
  const configWrites = [];
  if (options.reducedMotion) await page.emulateMedia({ reducedMotion: 'reduce' });
  const seasonalConfig = { enabled: true, festivalScope: 'all', hemisphere: 'north', previewOverride };
  let config = {
    enabled: true, sizePx: 64, positionXRatio: 0.63, mode: 'full', overrideHarnessId,
    companions: options.companions ?? [], seasonalInteractionEnabled: options.seasonalInteractionEnabled ?? true,
  };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: `
      <style>
        [data-composer-seat]{--dsh-composer-side-clearance:0px;margin:160px auto 10px;width:700px;position:relative;display:flex;flex-direction:column;gap:8px}
        #dock{display:contents}
        [data-composer-card]{position:relative;height:112px;background:#eee}
        #panel{max-width:760px;margin:auto}
      </style>
      <div data-composer-seat><div id="dock"></div><div data-composer-card><textarea></textarea></div></div>
      <div id="panel"></div>` });
    if (pathname.endsWith('/composer-mascots/manifest')) return route.fulfill({ json: { ok: true, manifest: catalog } });
    if (pathname.endsWith('/composer-mascots/config')) {
      if (route.request().method() === 'PUT') {
        const { companionPositions, expectedOverrideHarnessId, ...patch } = route.request().postDataJSON();
        const next = { ...config, ...patch };
        if (expectedOverrideHarnessId !== undefined && expectedOverrideHarnessId !== next.overrideHarnessId) {
          next.positionXRatio = config.positionXRatio;
        }
        if (companionPositions) {
          next.companions = next.companions.map(item => {
            const ratio = companionPositions[item.harnessId];
            if (!Number.isFinite(ratio)) return item;
            return { ...item, positionXRatio: Math.max(0, Math.min(1, Math.round(ratio * 1000) / 1000)) };
          });
        }
        config = next;
        writes.push({ route: 'mascot', ratio: config.positionXRatio });
        configWrites.push(structuredClone(config));
      }
      return route.fulfill({ json: { ok: true, config } });
    }
    if (pathname.endsWith('/composer-mascots/atlas')) {
      const entry = catalog.mascots.find(item => item.harnessId === searchParams.get('harnessId'));
      const file = searchParams.get('pack') === 'seasonal' ? entry?.seasonalAtlasFile : entry?.atlasFile;
      if (file) return route.fulfill({ path: join(mascots, 'assets/atlases', file) });
    }
    if (pathname.endsWith('/seasonal/config')) {
      if (route.request().method() === 'PUT') writes.push({ route: 'seasonal' });
      return route.fulfill({ json: { ok: true, config: seasonalConfig } });
    }
    const asset = pathname.match(/\/seasonal\/assets\/(frames|props)\/([a-z0-9-]+\.webp)$/);
    if (asset) return route.fulfill({ path: join(seasonal, 'assets', asset[1], asset[2]) });
    if (pathname.endsWith('/composer-mascots-row-state') || pathname.endsWith('/seasonal-row-state')) {
      return route.fulfill({ json: { ok: true, enabled: true } });
    }
    return route.abort();
  });
  await page.goto('http://test.local/');
  for (const name of ['react', 'react-dom']) {
    await page.addScriptTag({ path: join(root, 'node_modules', name, 'umd', name + '.production.min.js') });
  }
  await page.evaluate(() => {
    const modules = {
      react: React, 'react-dom': ReactDOM, 'react-dom/client': ReactDOM,
      'react/jsx-runtime': { jsx: (tag, props, key) => React.createElement(tag, key == null ? props : { ...props, key }) },
    };
    const listeners = new Set();
    const registry = {
      subscribeModules(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      *activeRecords() {
        if (window.retainedHost) yield window.retainedHost;
        for (const [id, exports] of Object.entries(modules)) yield { id, exports };
      },
    };
    window.listenerCount = () => listeners.size;
    window.publishModules = () => { for (const listener of [...listeners]) listener(); };
    window.__ModuleLoader__ = { load({ id, factory }) {
      if (id === 'dsh-plugin-wallpaper-engine' && modules[id]) {
        window.retainedHost = { id, exports: modules[id] };
      }
      modules[id] = factory(dep => modules[dep]);
      publishModules();
      if (id !== 'dsh-pet') return;
      modules[id].apply({
        locale: { bind: () => key => key },
        get: name => name === 'modules' ? registry : undefined, provide() {},
        effect(cb, label) {
          if (label === 'dsh-pet: wallpaper companions') window.disposePanel = cb();
        },
        slots: {
          inject(name, cb) { for (const _ of cb()) {} },
          register({ id }, component) { if (id === 'pet-prism-companions') window.Stage = component; },
        },
      });
    }};
  });

  // Expose the real Beta renderer and observe the canvas engine only in this page.
  assert.ok(host.includes('return module.exports;') && pet.includes('rigRef.current = rig;'), 'bundle probes need updating');
  const loadWallpaper = () => page.addScriptTag({ content: host.replace('return module.exports;', `
    document.head.appendChild(document.createElement('style')).textContent = CSS;
    window.sections = () => wePanelSectionsOf('appearance');
    window.beta = () => renderAppearanceTab({ sel: {}, appearanceSubTab: 'beta' });
    return module.exports;`) });
  await page.addScriptTag({ content: pet.replace('rigRef.current = rig;', `
    rigRef.current = rig;
    window.companionRig = rig;
    window.roofCatches = [];
    window.roofEvents = [];
    const notify = rig.notify;
    rig.notify = (event, data) => {
      window.roofEvents.push({ event, data });
      if (event === 'ripple') window.rippleX = data.x;
      if (event === 'roof-catch') {
        const flight = document.querySelector('.dsh-pet-prism-star')?.getAnimations()[0];
        window.roofCatches.push(flight?.effect.getComputedTiming().progress ?? null);
      }
      return notify(event, data);
    };`) });
  const ids = () => page.evaluate(() => sections().map(section => section.id));
  const companionId = 'dsh-pet-pixel-companions';
  await loadWallpaper();
  assert.deepEqual(await ids(), [companionId], 'a late host registers before any mascot events');
  if (previewOverride) await page.addScriptTag({ content: seasonalBundle });
  const pixelsFirst = options.firstOnRoof === 'pixels';
  const mountPixelStage = () => page.evaluate(() => {
    window.dockRoot = ReactDOM.createRoot(document.querySelector('#dock'));
    dockRoot.render(React.createElement(Stage, { sessionId: 'test', session: {}, useProjection: () => ({}) }));
  });
  if (pixelsFirst) {
    await mountPixelStage();
    await page.locator('.dsh-pet-prism-stage [data-mascot-id]').first().waitFor();
  }
  await page.addScriptTag({ content: mascotBundle });
  await page.evaluate(() => {
    window.panelRoot = ReactDOM.createRoot(document.querySelector('#panel'));
    panelRoot.render(beta());
  });
  if (!pixelsFirst) {
    if (options.firstOnRoof === 'models') await page.locator('[data-composer-mascot-button]').first().waitFor();
    await mountPixelStage();
  }
  if (!previewOverride) assert.deepEqual(await ids(), ['composer-mascots', companionId]);
  else assert.deepEqual((await ids()).sort(), ['composer-mascots', companionId, 'seasonal-atmosphere'].sort());
  const switchFor = label => page.getByLabel(label);
  const clickSwitch = async label => {
    const input = switchFor(label);
    const wrapper = page.locator('label.we-picker__switch').filter({ has: input });
    if (await wrapper.count()) await wrapper.click();
    else await input.click();
  };
  if (!options.persistedPreferences) {
    await clickSwitch('pixelCompanionsEnable');
    await switchFor('pixelCompanionsRoster').selectOption('quad-minis');
  }
  if ((options.still ?? Boolean(previewOverride)) && !options.persistedPreferences) {
    await clickSwitch('pixelCompanionsReducedMotion');
    await page.locator('.dsh-pet-prism-roof[data-ag-cs-motion="off"]').waitFor({ state: 'attached' });
    await page.locator('[data-mini-crab]').nth(2).waitFor();
  }
  const toggle = { click: () => clickSwitch('pixelCompanionsEnable') };
  const actors = page.locator('.dsh-pet-prism-stage [data-mascot-id]');
  await actors.nth(3).waitFor();
  assert.equal(await actors.count(), 4);
  assert.equal(await page.locator('.dsh-pet-prism-stage').count(), 1);
  assert.ok(await page.evaluate(id => sections().find(section => section.id === id)?.isActive(), companionId));
  const modelAnchors = page.locator('.we-pmx-mascot-anchor');
  const anchor = modelAnchors.first();
  const mascot = anchor.locator('[data-composer-mascot-button]');
  await mascot.waitFor();
  if (overrideHarnessId) {
    const selectedAnchor = page.locator('.we-pmx-mascot-anchor[data-mascot-id="' + overrideHarnessId + '"]');
    if (await selectedAnchor.count()) assert.equal(await selectedAnchor.count(), 1);
    else assert.equal(await page.locator('[data-composer-mascot-stage]').getAttribute('data-composer-mascot-harness'), overrideHarnessId);
  }
  if (await modelAnchors.count()) assert.equal(await anchor.evaluate(el => getComputedStyle(el).position), 'absolute');
  const waitForSave = () => page.waitForResponse(response => response.request().method() === 'PUT' &&
    new URL(response.url()).pathname.endsWith('/composer-mascots/config'));
  return { page, errors, writes, configWrites, loadWallpaper, ids, companionId, toggle, actors, mascot, anchor,
    modelAnchors, clickSwitch, waitForSave, savedRatio: () => config.positionXRatio,
    savedConfig: () => structuredClone(config) };
}

async function checkMascot(overrideHarnessId) {
  const { page, errors, loadWallpaper, ids, companionId, toggle, actors, mascot, anchor, waitForSave, savedRatio } =
    await openFixture(overrideHarnessId);
  const star = page.locator('.dsh-pet-prism-star');
  const home = await anchor.boundingBox();
  // Capture the approach and return as well as the instant of the catch. Sampling
  // only the endpoints would miss an animation that leaves the rim in between.
  const tracking = anchor.evaluate(async el => {
    const card = document.querySelector('[data-composer-card]');
    const start = el.getBoundingClientRect();
    const deadline = performance.now() + 10_000;
    let frames = 0;
    let maxGap = 0;
    let maxTravel = 0;
    let maxScaleChange = 0;
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = el.getBoundingClientRect();
      maxGap = Math.max(maxGap, Math.abs(rect.bottom - card.getBoundingClientRect().top));
      maxTravel = Math.max(maxTravel, Math.abs(rect.left + rect.width / 2 - start.left - start.width / 2));
      maxScaleChange = Math.max(maxScaleChange, Math.abs(rect.height - start.height), Math.abs(rect.width - start.width));
      if (document.querySelector('.dsh-pet-prism-star')) frames++;
      else if (frames) break;
    } while (el.isConnected && performance.now() < deadline);
    return { frames, maxGap, maxTravel, maxScaleChange };
  });
  const [motion] = await Promise.all([
    tracking,
    star.waitFor(),
    page.waitForFunction(() => companionRig.getLayoutSnapshot().lastInteraction.type === 'roof-catch'),
  ]);
  await star.waitFor({ state: 'detached' });
  const { frames, maxGap, maxTravel, maxScaleChange } = motion;
  assert.ok(frames > 1, 'the autonomous game must span multiple rendered frames');
  assert.ok(maxTravel > 5 || maxScaleChange > 1, 'the wallpaper mascot must approach or visibly react to its companion');
  assert.ok(maxGap <= 1, overrideHarnessId + ' left the rim by ' + maxGap + 'px while playing catch');
  assert.equal((await anchor.boundingBox()).x, home.x, 'play does not change the saved position');
  await mascot.click();
  await page.waitForFunction(() => Number.isFinite(window.rippleX));
  await star.waitFor();
  await actors.first().press('Enter');
  assert.ok(await anchor.evaluate(el => el.getAnimations().some(a => a.constructor === Animation)), 'mascot replies');

  // Grab the mascot while it is next to its partner, away from the saved home.
  // Its native controller must persist the visible position plus the pointer delta.
  await page.waitForFunction(() => {
    const visit = document.querySelector('.we-pmx-mascot-anchor').getAnimations().find(a => a.constructor === Animation);
    return visit?.effect.getComputedTiming().progress >= 0.46;
  });
  const card = await page.locator('[data-composer-card]').boundingBox();
  const start = await anchor.boundingBox();
  assert.ok(Math.abs(start.x - home.x) > 5, 'the drag must start away from the saved home');
  const x = Math.round(start.x + start.width / 2);
  const y = Math.round(start.y + start.height / 2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  const down = await anchor.boundingBox();
  await page.mouse.move(x - 8, y);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const firstMove = await anchor.boundingBox();
  await page.mouse.move(x - 70, y, { steps: 5 });
  const save = waitForSave();
  await page.mouse.up();
  await save;
  await star.waitFor({ state: 'detached' });
  const dropped = await anchor.boundingBox();
  const expectedX = start.x - 70;
  const savedX = card.x + savedRatio() * card.width;
  const drag = { start: start.x, down: down.x, firstMove: firstMove.x, dropped: dropped.x, expectedX, savedX };
  const detail = overrideHarnessId + ' drag ' + JSON.stringify(drag);
  assert.ok(Math.abs(down.x - start.x) < 1, 'pointer-down snapped home: ' + detail);
  assert.ok(Math.abs(firstMove.x - (start.x - 8)) < 1, 'movement jumped after grabbing: ' + detail);
  assert.ok(Math.abs(dropped.x - expectedX) < 1, 'drop jumped: ' + detail);
  assert.ok(Math.abs(savedX - expectedX) < 1, 'saved position differs from drop: ' + detail);

  // Repeated keyboard activation must keep a single game and its resources.
  // Hold across the original deadline, then tap after the eventual response.
  await page.evaluate(() => { window.roofCatches = []; });
  await actors.first().press('Enter');
  await star.waitFor();
  await actors.first().press('Enter');
  await actors.first().press('Space');
  assert.equal(await star.count(), 1, 'repeated companion activation leaves one star');
  const holdMascot = async () => {
    const box = await mascot.boundingBox();
    assert.ok(box, 'the mascot is visible during the catch');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    assert.equal(await star.evaluate(el => el.getAnimations()[0].playState), 'paused', 'holding the mascot pauses the star');
  };
  await holdMascot();
  const flightRemaining = await star.evaluate(el => {
    const flight = el.getAnimations()[0];
    const timing = flight.effect.getTiming();
    return timing.delay + Number(timing.duration) - Number(flight.currentTime);
  });
  await page.waitForTimeout(flightRemaining + 100);
  assert.equal(await page.evaluate(() => roofCatches.length), 0, 'holding pauses the pending catch response');
  await page.mouse.up();
  await page.waitForFunction(() => roofCatches.length > 0);
  assert.ok(await page.evaluate(() => roofCatches[0] >= 0.8), 'the resumed reply waits for the returning star');
  await holdMascot();
  await page.mouse.up();
  await star.waitFor({ state: 'detached' });
  const catchReplies = await page.evaluate(() => roofCatches.length);
  assert.equal(catchReplies, 1, 'tapping after the catch cannot schedule a duplicate reply');
  assert.equal(await star.count(), 0, 'the completed game removes every star');
  await actors.first().press('Enter');
  await star.waitFor();

  // Replace only the wallpaper bundle. DSH can briefly report both records.
  await page.evaluate(() => {
    window.previous = sections()[1];
    window.originalStage = document.querySelector('.dsh-pet-prism-stage');
  });
  await loadWallpaper();
  assert.deepEqual(await ids(), [companionId]);
  assert.ok(await page.evaluate(() => {
    window.retainedHost = undefined;
    publishModules();
    panelRoot.render(beta());
    return previous.render() === null && !previous.isActive() && sections()[0].isActive();
  }), 'only the current registry owns the active panel');
  assert.equal(await page.getByLabel('pixelCompanionsRoster').inputValue(), 'quad-minis');
  assert.ok(await page.evaluate(() => originalStage === document.querySelector('.dsh-pet-prism-stage')));
  await toggle.click();
  await actors.first().waitFor({ state: 'detached' });
  assert.equal(await star.count(), 0);
  assert.equal(await anchor.evaluate(el => el.getAnimations().length), 0);
  assert.ok(await page.evaluate(() => {
    disposePanel();
    return listenerCount() === 0 && !sections()[0].isActive() && sections()[0].render() === null;
  }));
  await page.addScriptTag({ content: pet });
  assert.deepEqual(await ids(), [companionId]);
  assert.ok(await page.evaluate(() => Boolean(sections()[0].render())), 'reload restores the existing section');
  await page.evaluate(() => { disposePanel(); window.__weMascotsTeardown(); });
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Wallpaper Engine OK:', overrideHarnessId, { frames, maxGap, maxTravel, maxScaleChange, drag, catchReplies },
    'real Beta panel, shared stage, two-way interactions, teardown and reload.');
}

async function checkMascotSelection() {
  const { page, errors, configWrites, waitForSave, savedConfig } =
    await openFixture(null, 'festival:christmas', {
      still: true,
      reducedMotion: true,
      seasonalInteractionEnabled: true,
    });
  const brand = id => page.locator('[data-composer-mascot-picker-grid] [data-mascot-brand-id="' + id + '"]');
  const auto = page.locator('.we-pmx-mascot-auto-chip');
  const ids = ['gpt', 'deepseek', 'claude', 'gemini'];
  const fifthId = catalog.mascots.find(entry => !ids.includes(entry.harnessId))?.harnessId;
  assert.ok(fifthId, 'catalog provides a fifth model for the four-selection limit test');
  for (const id of ids) {
    const save = waitForSave();
    await brand(id).click();
    await save;
    assert.equal(await brand(id).getAttribute('aria-pressed'), 'true', id + ' is selected');
  }
  let config = savedConfig();
  assert.equal(config.overrideHarnessId, ids[0], 'the first selection retains the existing primary config field');
  assert.deepEqual(config.companions.map(item => item.harnessId), ids.slice(1), 'remaining models use companions');
  assert.equal(config.companions.length, 3, 'the additional selection list is capped at three');
  assert.equal(await brand(fifthId).isDisabled(), true, 'a fifth mascot is disabled at the selection limit');
  await page.waitForFunction(expected => document.querySelectorAll('.we-pmx-mascot-anchor[data-mascot-id]').length === expected, 4);
  const anchors = page.locator('.we-pmx-mascot-anchor[data-mascot-id]');
  const anchorFor = id => page.locator('.we-pmx-mascot-anchor[data-mascot-id="' + id + '"]');
  const positions = () => anchors.evaluateAll(elements => elements.map(el => {
    const rect = el.getBoundingClientRect();
    return {
      id: el.dataset.mascotId,
      x: rect.x,
      y: rect.y,
      state: el.dataset.composerMascotState,
    };
  }));
  const renderedIds = (await positions()).map(item => item.id).sort();
  assert.deepEqual(renderedIds, [...ids].sort(), 'all four selected models have distinct anchors');
  assert.equal((await anchors.evaluateAll(elements => new Set(elements.map(el => el.dataset.mascotId)).size)), 4);

  const card = await page.locator('[data-composer-card]').boundingBox();
  assert.ok(card);
  const targetRatios = new Map([
    ['deepseek', 0.30],
    ['gpt', 0.008],
    ['claude', 0.56],
    ['gemini', 0.90],
  ]);
  const completedWrites = configWrites.length;
  for (const [id, positionXRatio] of targetRatios) {
    const anchor = anchorFor(id);
    const start = await anchor.boundingBox();
    assert.ok(start, id + ' anchor is available to drag');
    const before = await positions();
    const pointerY = Math.round(start.y + start.height / 2);
    const pointerStartX = Math.round(start.x + start.width / 2);
    const targetLeft = card.x + card.width * positionXRatio;
    await page.mouse.move(pointerStartX, pointerY);
    await page.mouse.down();
    await page.mouse.move(targetLeft + start.width / 2, pointerY, { steps: 12 });
    const save = waitForSave();
    await page.mouse.up();
    const response = await save;
    if (useSource) {
      const patch = response.request().postDataJSON();
      const primary = id === ids[0];
      const ratio = primary ? patch.positionXRatio : patch.companionPositions?.[id];
      assert.ok(Number.isFinite(ratio) && Math.abs(ratio - positionXRatio) < 0.003, id + ' submits its own drop point');
      const expected = primary
        ? { positionXRatio: ratio, expectedOverrideHarnessId: id }
        : { companionPositions: { [id]: ratio } };
      assert.deepEqual(patch, expected, 'a drag must only update the selected mascot');
    }
    await page.waitForTimeout(90);
    const after = await positions();
    const moved = after.find(item => item.id === id);
    const detail = JSON.stringify({ id, requested: positionXRatio, before, after, config: savedConfig() });
    assert.ok(moved && Math.abs(moved.x - targetLeft) < 2, 'dragged model reaches its own position: ' + detail);
    assert.ok(moved && Math.abs((moved.x - card.x) / card.width - positionXRatio) < 0.003,
      'dragged model remains within its independent left-edge range: ' + detail);
    for (const other of before) {
      if (other.id === id) continue;
      const current = after.find(item => item.id === other.id);
      assert.ok(current && Math.abs(current.x - other.x) <= 1 && Math.abs(current.y - other.y) <= 1,
        'dragging ' + id + ' moved ' + other.id + ': ' + detail);
    }
    const committed = savedConfig();
    const committedRatio = id === committed.overrideHarnessId
      ? committed.positionXRatio
      : committed.companions.find(item => item.harnessId === id)?.positionXRatio;
    assert.ok(Math.abs(committedRatio - positionXRatio) < 0.003, 'drag persists the matching model ratio: ' + detail);
  }
  assert.equal(configWrites.length, completedWrites + 4, 'each model drag performs one independent persistence update');
  const seasonalSwitch = page.locator('button[role="switch"][aria-label*="节气互动"]');
  assert.equal(await seasonalSwitch.count(), 1, 'multi selection exposes one shared seasonal-interaction switch');
  assert.equal(savedConfig().seasonalInteractionEnabled, true);
  await page.waitForFunction(() => document.querySelector('[data-pmx-seasonal-prop-button="christmas-tree"]'));
  const prop = page.locator('[data-pmx-seasonal-prop-button="christmas-tree"]');
  const propBox = await prop.boundingBox();
  assert.ok(propBox);
  const beforeSummon = await positions();
  await prop.dblclick({ position: { x: 4, y: Math.min(24, propBox.height / 2) } });
  await page.waitForFunction(() => window.__prismuxSeasonalSceneBridge?.getState().lastInteraction?.actor === 'user');
  await page.waitForFunction(() => [...document.querySelectorAll('.we-pmx-mascot-anchor[data-mascot-id]')]
    .filter(anchor => ['walking', 'seasonal_play'].includes(anchor.dataset.composerMascotState)).length === 1,
  null, { timeout: 5000 });
  const activeModels = await page.evaluate(() => {
    const anchors = [...document.querySelectorAll('.we-pmx-mascot-anchor[data-mascot-id]')];
    return anchors.filter(anchor => ['walking', 'seasonal_play'].includes(anchor.dataset.composerMascotState))
      .map(anchor => anchor.dataset.mascotId);
  });
  assert.equal(activeModels.length, 1, 'a single prop summon assigns one of the four models');
  const summonedId = activeModels[0];
  await page.waitForFunction(id => {
    const anchor = document.querySelector('.we-pmx-mascot-anchor[data-mascot-id="' + id + '"]');
    return anchor && anchor.dataset.composerMascotState === 'seasonal_play';
  }, summonedId);
  const otherIds = beforeSummon.map(item => item.id).filter(id => id !== summonedId);
  for (const id of otherIds) {
    const state = await anchorFor(id).getAttribute('data-composer-mascot-state');
    assert.notEqual(state, 'seasonal_play', id + ' must not also be summoned');
  }
  await page.waitForFunction(() => [...document.querySelectorAll('.we-pmx-mascot-anchor[data-mascot-id]')]
    .every(anchor => !['walking', 'seasonal_play'].includes(anchor.dataset.composerMascotState)), null, { timeout: 8000 });
  const beforeAuto = await positions();
  assert.deepEqual(beforeAuto.map(item => item.id).sort(), [...ids].sort());
  for (const before of beforeSummon) {
    const after = beforeAuto.find(item => item.id === before.id);
    assert.ok(after && Math.abs(after.x - before.x) <= 1.5 && Math.abs(after.y - before.y) <= 1.5,
      before.id + ' returns to its saved position after the seasonal summon');
  }
  const autoSave = waitForSave();
  await auto.click();
  await autoSave;
  config = savedConfig();
  assert.equal(config.overrideHarnessId, null, 'Auto clears the primary override');
  assert.deepEqual(config.companions, [], 'Auto clears every additional selection');
  assert.equal(await auto.getAttribute('aria-pressed'), 'true');
  await page.waitForFunction(() => document.querySelectorAll('.we-pmx-mascot-anchor').length === 1);
  assert.equal(await page.locator('[data-composer-mascot-stage][data-composer-mascot-override="false"]').count(), 1,
    'Auto returns to model-driven selection');
  assert.deepEqual(errors, []);
  await page.evaluate(() => {
    window.seasonalUnsubscribe?.();
    dockRoot.unmount();
    panelRoot.unmount();
    disposePanel();
    window.__weMascotsTeardown?.();
    window.__weSeasonalTeardown?.();
  });
  await page.close();
  console.log('Multi-mascot selection OK:', { ids, targetRatios: [...targetRatios], config: savedConfig(), summonedId });
}

async function checkMascotDragCancellation() {
  const { page, mascot, anchor, modelAnchors, errors, configWrites } = await openFixture('gpt', null, {
    still: true,
    companions: [
      { harnessId: 'deepseek', positionXRatio: 0.16 },
      { harnessId: 'claude', positionXRatio: 0.38 },
      { harnessId: 'gemini', positionXRatio: 0.81 },
    ],
  });
  await modelAnchors.nth(3).waitFor();
  const touch = await page.context().newCDPSession(page);
  const touchEvent = (type, touchPoints) => touch.send('Input.dispatchTouchEvent', { type, touchPoints });
  const reports = [];
  for (const type of ['lostpointercapture', 'pointercancel']) {
    const start = await mascot.boundingBox();
    await mascot.evaluate((el, { eventType, startX }) => {
      const anchor = el.closest('.we-pmx-mascot-anchor');
      const sample = window.dragCancelSample = { startX };
      el.addEventListener('gotpointercapture', event => { sample.id = event.pointerId; }, { once: true });
      el.addEventListener(eventType, event => {
        sample.before = anchor.getBoundingClientRect().x;
        sample.trusted = event.isTrusted;
      }, { once: true, capture: true });
    }, { eventType: type, startX: start.x });
    const x = start.x + start.width / 2;
    const y = start.y + start.height / 2;
    const targetX = x + (type === 'lostpointercapture' ? -80 : 80);
    if (type === 'lostpointercapture') {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(targetX, y);
    } else {
      await touchEvent('touchStart', [{ x, y }]);
      await touchEvent('touchMove', [{ x: targetX, y }]);
    }
    await page.waitForFunction(() => {
      const anchor = document.querySelector('.we-pmx-mascot-anchor.is-dragging');
      return anchor && Math.abs(anchor.getBoundingClientRect().x - window.dragCancelSample.startX) > 60;
    });
    if (type === 'lostpointercapture') {
      await mascot.evaluate(el => el.releasePointerCapture(window.dragCancelSample.id));
      await page.mouse.move(targetX, y + 1); // Processes the pending capture release.
    } else {
      await touchEvent('touchCancel', []);
    }
    await page.waitForFunction(() => window.dragCancelSample.trusted);
    await anchor.evaluate(el => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await anchor.boundingBox();
    const before = await page.evaluate(() => window.dragCancelSample.before);
    assert.ok(Math.abs(before - start.x) > 60 && await anchor.evaluate(el => !el.classList.contains('is-dragging')),
      type + ' must cancel a visible drag and clear its state');
    if (type === 'lostpointercapture') await page.mouse.up();
    reports.push({ type, before, after: after.x });
  }
  assert.ok(reports.every(({ before, after }) => Math.abs(after - before) < 2), 'cancel jumped: ' + JSON.stringify(reports));
  assert.deepEqual(configWrites, [], 'cancelled drags preserve all four saved positions');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Drag cancellation OK:', reports);
}

async function checkZeroClickIdleLife() {
  const { page, modelAnchors, actors, errors, writes } = await openFixture('gpt', null, {
    simulated: true,
    firstOnRoof: 'models',
    persistedPreferences: { enabled: true, roster: 'quad-minis', reducedMotion: false },
    companions: [
      { harnessId: 'deepseek', positionXRatio: 0.16 },
      { harnessId: 'claude', positionXRatio: 0.38 },
      { harnessId: 'gemini', positionXRatio: 0.81 },
    ],
  });
  try {
    await modelAnchors.nth(3).waitFor();
    await actors.nth(3).waitFor();
    await page.locator('[data-mini-crab]').nth(2).waitFor();
    assert.equal(await page.locator('[data-composer-mascot-stage] > .dsh-pet-prism-stage').count(), 1);
    const idleMs = 46_000;
    const initial = await page.evaluate((idleMs) => {
      const models = [...document.querySelectorAll('.we-pmx-mascot-anchor[data-mascot-id]')];
      const pixels = [...document.querySelectorAll('.dsh-pet-prism-stage [data-mascot-id], .dsh-pet-prism-stage [data-mini-crab]')];
      const start = performance.now();
      const afterIdle = () => performance.now() - start >= idleMs;
      const catches = [];
      const actions = new Set();
      const ranges = new Map([...models, ...pixels].map(node => [node, { min: Infinity, max: -Infinity }]));
      document.querySelector('[data-composer-mascot-stage]').addEventListener('dsh-pet:roof-catch', event => {
        if (afterIdle()) catches.push(event.target.dataset.mascotId);
      });
      const originalDrawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (...args) {
        const anchor = this.canvas.closest?.('.we-pmx-mascot-anchor');
        const row = args[2] / args[4];
        if (afterIdle() && args.length === 9 && (row === 4 || row === 8) && anchor?.dataset.composerMascotAtlasPack === 'base') {
          actions.add(anchor.dataset.mascotId);
        }
        return originalDrawImage.apply(this, args);
      };
      const timer = setInterval(() => {
        if (!afterIdle()) return;
        for (const [node, range] of ranges) {
          const x = node.getBoundingClientRect().left;
          range.min = Math.min(range.min, x);
          range.max = Math.max(range.max, x);
        }
      }, 100);
      window.readIdleProbe = () => {
        clearInterval(timer);
        const travel = nodes => nodes.map(node => ranges.get(node).max - ranges.get(node).min);
        return {
          elapsed: performance.now() - start,
          modelTravel: travel(models),
          pixelTravel: travel(pixels),
          catches,
          actions: [...actions],
          pixelCaught: roofEvents.some(event => event.event === 'roof-catch'),
        };
      };
      return {
        modelIds: models.map(element => element.dataset.mascotId),
        pixelCount: pixels.length,
      };
    }, idleMs);
    assert.deepEqual(initial.modelIds, ['gpt', 'deepseek', 'claude', 'gemini'], 'the persisted four-model order is restored');
    assert.equal(initial.pixelCount, 7, 'the persisted pixel roster is restored without a settings click');

    // Cross the old sleep deadline, then let the real star animation play.
    await page.clock.fastForward(idleMs);
    await new Promise(resolve => setTimeout(resolve, 14_000));
    const report = await page.evaluate(() => readIdleProbe());
    assert.equal(await modelAnchors.count(), 4, 'all selected models stay mounted');
    assert.ok(report.modelTravel.every(distance => distance > 5), 'all models keep patrolling after idle');
    assert.ok(report.pixelTravel.some(distance => distance > 5), 'pixel pets keep moving after idle');
    assert.ok(report.pixelCaught && report.catches.length > 0, 'pixels and models both catch a star after idle');
    assert.ok(report.actions.length >= 3, 'model canvases play pet or celebrate rows after idle');
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, [], 'autonomous movement and catch never change a model home position');
    console.log('Zero-click idle life OK:', report);
  } finally {
    await page.close();
  }
}

async function checkMascotSharedLayer() {
  const { page, modelAnchors, actors, errors } = await openFixture('gpt', null, {
    firstOnRoof: 'pixels',
    persistedPreferences: { enabled: true, roster: 'quad-minis', reducedMotion: false },
    companions: [
      { harnessId: 'deepseek', positionXRatio: 0.16 },
      { harnessId: 'claude', positionXRatio: 0.38 },
      { harnessId: 'gemini', positionXRatio: 0.81 },
    ],
  });
  try {
    await modelAnchors.nth(3).waitFor();
    await actors.nth(3).waitFor();
    const shared = page.locator('[data-composer-mascot-stage] > .dsh-pet-prism-stage');
    await shared.waitFor();
    assert.equal(await shared.count(), 1);
    assert.equal(await shared.locator('[data-mascot-id]').count(), 4);
    assert.equal(await shared.locator('[data-mini-crab]').count(), 3);
    assert.deepEqual(errors, []);
    console.log('Shared layer OK: 4 model mascots, 4 pixel pets and 3 mini crabs.');
  } finally {
    await page.close();
  }
}

async function checkMascotPeerInteractions() {
  const { page, actors, modelAnchors, errors, writes } = await openFixture('gpt', null, {
    companions: [
      { harnessId: 'deepseek', positionXRatio: 0.16 },
      { harnessId: 'claude', positionXRatio: 0.38 },
      { harnessId: 'gemini', positionXRatio: 0.81 },
    ],
  });
  await modelAnchors.nth(3).waitFor();
  await page.evaluate(() => {
    window.collisions = [];
    window.walkers = new Set();
    const stage = document.querySelector('[data-composer-mascot-stage]');
    window.receiverPairs = [];
    stage.addEventListener('dsh-pet:roof-catch', event => {
      const initiator = [...stage.querySelectorAll('.we-pmx-mascot-anchor')]
        .find(element => element.getAnimations().some(animation => animation.constructor === Animation));
      receiverPairs.push({ initiator: initiator?.dataset.mascotId, receiver: event.target.dataset.mascotId });
    });
    new MutationObserver(records => {
      for (const { target, attributeName } of records) {
        const { mascotId, roofWalk, roofBump } = target.dataset;
        if (attributeName === 'data-roof-walk' && roofWalk) walkers.add(mascotId);
        if (attributeName === 'data-roof-bump' && roofBump) collisions.push([mascotId, roofBump]);
      }
    }).observe(stage, { subtree: true, attributeFilter: ['data-roof-walk', 'data-roof-bump'] });
  });
  const star = page.locator('.dsh-pet-prism-star');
  for (const actor of [actors.first(), page.locator('[data-mini-crab]').first()]) {
    // Measure on the same keydown used by the real handler. The nearest
    // recipient may change while the actors are walking.
    await actor.evaluate(el => el.addEventListener('keydown', () => {
      const center = node => {
        const box = node.getBoundingClientRect();
        return box.left + box.width / 2;
      };
      const x = center(el);
      const models = [...document.querySelectorAll('.we-pmx-mascot-anchor')];
      models.sort((a, b) => Math.abs(center(a) - x) - Math.abs(center(b) - x));
      window.nearest = models[0].dataset.mascotId;
      receiverPairs.length = 0;
    }, { once: true }));
    await actor.press('Enter');
    await star.waitFor();
    await star.waitFor({ state: 'detached' });
    const { expected, replies } = await page.evaluate(() => ({ expected: nearest, replies: receiverPairs.map(pair => pair.receiver) }));
    assert.deepEqual(replies, [expected], 'the closest model catches exactly once');
  }
  // The third spontaneous game passes the star between two model mascots.
  // Use their real animation and event, with no manual invitation.
  await page.evaluate(() => { receiverPairs.length = 0; });
  await page.waitForFunction(() => receiverPairs.some(({ initiator, receiver }) => initiator && receiver !== initiator), null,
    { timeout: 55000 });
  const report = await page.evaluate(() => ({
    receiverPairs, walkers: [...walkers], collisions,
    bumpIds: roofEvents.filter(event => event.event === 'roof-bump').map(event => event.data.id),
  }));
  const peerReceivers = report.receiverPairs.filter(({ initiator, receiver }) => initiator && receiver !== initiator);
  assert.ok(peerReceivers.length > 0, 'a peer catches the star; the returning sender catch does not count as a receiver');
  assert.equal(report.walkers.length, 4, 'every model patrols the shared roof');
  assert.ok(report.collisions.some(([, id]) => report.bumpIds.includes(id)), 'both actors register a physical encounter');
  assert.deepEqual(writes, [], 'strolls and games never write a home position');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Shared roof OK:', peerReceivers[0].initiator, 'to', peerReceivers[0].receiver, report.walkers, report.bumpIds);
}

async function checkSeasonalDragInteraction(overrideHarnessId, kind, previewOverride) {
  const checkSnowmanHandoff = kind === 'winter-snowman' &&
    (useSource || mascotBundle.includes('MASCOT_PICKER_MAX_SELECTION'));
  const companions = checkSnowmanHandoff
    ? ['gpt', 'deepseek', 'claude', 'gemini'].filter(id => id !== overrideHarnessId).slice(0, 3)
      .map((harnessId, index) => ({ harnessId, positionXRatio: [0.008, 0.40, 0.90][index] }))
    : [];
  const { page, errors, writes, anchor, mascot, clickSwitch, waitForSave } =
    await openFixture(overrideHarnessId, previewOverride, { companions });
  const prop = page.locator('.we-pmx-seasonal-prop-anchor');
  const button = page.locator('[data-pmx-seasonal-prop-button="' + kind + '"]');
  const artwork = page.locator('[data-pmx-seasonal-prop-artwork]');
  const peers = page.locator('.dsh-pet-prism-stage [data-mascot-id], .dsh-pet-prism-stage [data-mini-crab]');
  const peerPositions = () => peers.evaluateAll(elements => elements.map(el => {
    const rect = el.getBoundingClientRect();
    return { id: el.dataset.mascotId || el.dataset.miniCrab, x: rect.x, y: rect.y };
  }));
  await page.waitForFunction(propKind => {
    const img = document.querySelector('[data-pmx-seasonal-prop-img="' + propKind + '"]');
    return img?.complete && img.naturalWidth > 0 &&
      window.__prismuxSeasonalSceneBridge?.getState().registeredProp?.propKind === propKind;
  }, kind);
  await page.evaluate(() => {
    const bridge = window.__prismuxSeasonalSceneBridge;
    window.seasonalInteractions = [];
    let lastSeq = bridge.getState().lastInteraction?.seq;
    window.seasonalUnsubscribe = bridge.subscribe(({ lastInteraction }) => {
      if (lastInteraction && lastInteraction.seq !== lastSeq) {
        lastSeq = lastInteraction.seq;
        window.seasonalInteractions.push(lastInteraction);
      }
    });
  });
  const card = await page.locator('[data-composer-card]').boundingBox();
  const start = await anchor.boundingBox();
  const propBefore = await prop.boundingBox();
  const peersBefore = await peerPositions();
  assert.ok(card && start && propBefore, 'the seasonal fixture has a card, mascot and prop');
  assert.equal(peersBefore.length, 7, 'four companions and three mini crabs share the rim');
  const expectedRatio = 0.81;
  const expectedLeft = card.x + card.width * expectedRatio;
  const pointerY = Math.round(start.y + start.height / 2);
  await page.mouse.move(start.x + start.width / 2, pointerY);
  await page.mouse.down();
  await page.mouse.move(expectedLeft + start.width / 2, pointerY, { steps: 14 });
  const save = waitForSave();
  await page.mouse.up();
  await save;
  await page.waitForTimeout(550);
  const dropped = await anchor.boundingBox();
  const peersAfter = await peerPositions();
  assert.deepEqual(peersAfter.map(peer => peer.id), peersBefore.map(peer => peer.id));
  const peerDeltas = peersAfter.map((peer, index) => ({
    id: peer.id, x: peer.x - peersBefore[index].x, y: peer.y - peersBefore[index].y,
  }));
  const result = {
    kind, expectedLeft, droppedLeft: dropped?.x, savedRatio: writes[0]?.ratio, peerDeltas,
    interactions: await page.evaluate(() => seasonalInteractions),
    burstAfterDrag: await artwork.getAttribute('data-pmx-seasonal-prop-bursting'),
  };
  assert.ok(dropped && Math.abs(dropped.x - expectedLeft) < 2, 'mascot stays at the drop: ' + JSON.stringify(result));
  const expectedWrites = [{ route: 'mascot', ratio: expectedRatio }];
  assert.deepEqual(writes, expectedWrites, 'drag saves only the mascot position');
  assert.deepEqual(result.interactions, [], 'dragging near the prop leaves seasonal interactions independent');
  assert.equal(result.burstAfterDrag, '0', 'manual mascot drag leaves the prop at rest');
  assert.deepEqual(await prop.boundingBox(), propBefore, 'the prop keeps its own position and dimensions');
  for (const delta of peerDeltas) {
    assert.ok(Math.abs(delta.x) <= 2 && Math.abs(delta.y) <= 2, 'drag moved a peer: ' + JSON.stringify(delta));
  }
  // Leave the mascot far from the prop so the return walk gives the drag test
  // a measurable CSS left transition.
  await page.mouse.move(dropped.x + dropped.width / 2, pointerY);
  await page.mouse.down();
  await page.mouse.move(card.x + card.width * 0.30 + dropped.width / 2, pointerY, { steps: 10 });
  const moveAway = waitForSave();
  await page.mouse.up();
  await moveAway;
  expectedWrites.push({ route: 'mascot', ratio: 0.30 });
  assert.deepEqual(writes, expectedWrites);
  await button.dblclick({ position: { x: 4, y: 24 } });
  await page.waitForFunction(propId => seasonalInteractions.some(event =>
    event.actor === 'user' && event.propId === propId), 'roof:' + kind);
  await page.waitForFunction(() => document.querySelector('[data-pmx-seasonal-prop-artwork]')?.dataset.pmxSeasonalPropBursting === '1');
  await page.waitForFunction(() => seasonalInteractions.some(event => event.action === 'user-summon'));
  const transitionStart = await page.evaluate(() => new Promise((resolve, reject) => {
    const deadline = performance.now() + 5000;
    const findFrame = () => {
      const mascot = document.querySelector('.we-pmx-mascot-anchor');
      const card = document.querySelector('[data-composer-card]');
      const rect = mascot?.getBoundingClientRect();
      const rim = card?.getBoundingClientRect();
      const walk = mascot?.getAnimations().find(animation => animation.transitionProperty === 'left');
      const visibleRatio = rect && rim?.width ? (rect.left - rim.left) / rim.width : -1;
      if (walk && rect && visibleRatio > 0.38 && visibleRatio < 0.67) {
        // Freeze within this animation-frame callback. The following pointerdown
        // then targets the exact frame measured below, even with a busy test host.
        walk.pause();
        resolve({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
        return;
      }
      if (performance.now() >= deadline) {
        reject(new Error('seasonal return transition never entered the measurable drag window'));
        return;
      }
      requestAnimationFrame(findFrame);
    };
    requestAnimationFrame(findFrame);
  }));
  const transitionY = transitionStart.y + transitionStart.height / 2;
  const transitionDelta = -48;
  await page.evaluate(() => {
    window.seasonalDragOrigin = null;
    document.addEventListener('pointerdown', event => {
      if (event.target instanceof Element && event.target.closest('.we-pmx-mascot-anchor')) {
        window.seasonalDragOrigin = document.querySelector('.we-pmx-mascot-anchor').getBoundingClientRect().left;
      }
    }, { capture: true, once: true });
  });
  await page.mouse.move(transitionStart.x + transitionStart.width / 2, transitionY);
  await page.mouse.down();
  const pointerDownLeft = await page.evaluate(() => window.seasonalDragOrigin);
  await page.mouse.move(transitionStart.x + transitionStart.width / 2 + transitionDelta, transitionY, { steps: 1 });
  const transitionSave = waitForSave();
  await page.mouse.up();
  await transitionSave;
  await page.waitForTimeout(100);
  const transitionDrop = await anchor.boundingBox();
  const transitionExpectedLeft = pointerDownLeft + transitionDelta;
  const transitionResult = {
    kind, startLeft: pointerDownLeft, expectedLeft: transitionExpectedLeft, droppedLeft: transitionDrop?.x,
    deltaErrorPx: transitionDrop ? transitionDrop.x - transitionExpectedLeft : Number.POSITIVE_INFINITY,
    savedRatio: writes.at(-1)?.ratio, expectedRatio: (transitionExpectedLeft - card.x) / card.width,
  };
  assert.ok(transitionDrop && Math.abs(transitionResult.deltaErrorPx) < 2,
    'seasonal return transition must keep manual drag under the pointer: ' + JSON.stringify(transitionResult));
  assert.ok(Math.abs(transitionResult.savedRatio - transitionResult.expectedRatio) < 0.003,
    'seasonal return transition must save the visible drag origin: ' + JSON.stringify(transitionResult));
  assert.deepEqual(writes, [
    ...expectedWrites,
    { route: 'mascot', ratio: transitionResult.savedRatio },
  ], 'direct prop interaction preserves the in-flight return drag position');
  if (checkSnowmanHandoff) {
    await page.locator('.we-pmx-mascot-anchor').nth(3).waitFor();
    await clickSwitch('pixelCompanionsReducedMotion');
    await mascot.press('Enter');
    const star = page.locator('.dsh-pet-prism-star');
    await star.waitFor();
    // Freeze the model mid-approach while the star and its trip are still active.
    await page.waitForFunction(el => {
      const visit = el.getAnimations().find(animation => animation.constructor === Animation);
      const progress = visit?.effect.getComputedTiming().progress ?? 0;
      if (progress < 0.30 || progress > 0.38) return false;
      visit.pause();
      return true;
    }, await anchor.elementHandle());
    const interactionCount = await page.evaluate(() => seasonalInteractions.length);
    await button.press('Enter');
    await star.waitFor({ state: 'detached', timeout: 500 });
    await page.waitForFunction(start => seasonalInteractions.slice(start).some(event =>
      event.actor === 'pet' && event.action === 'user-summon'), interactionCount);
    const seasonalResponders = await page.evaluate(start => seasonalInteractions.slice(start)
      .filter(event => event.actor === 'pet' && event.action === 'user-summon')
      .map(event => event.petHarnessId), interactionCount);
    assert.deepEqual(seasonalResponders, [overrideHarnessId], 'only the primary mascot answers the snowman during catch');
    const visitors = await page.locator('.we-pmx-mascot-anchor[data-composer-mascot-visiting]').evaluateAll(elements =>
      elements.map(el => el.dataset.mascotId));
    assert.deepEqual(visitors, [overrideHarnessId], 'the snowman takes priority over the primary catch game');
    assert.equal(writes.length, expectedWrites.length + 1, 'the snowman handoff does not save any model position');
    console.log('Snowman takes priority over catch:', seasonalResponders[0]);
  }
  await page.evaluate(() => {
    seasonalUnsubscribe();
    dockRoot.unmount();
    panelRoot.unmount();
    disposePanel();
    window.__weMascotsTeardown();
    window.__weSeasonalTeardown();
  });
  assert.deepEqual(errors, []);
  await page.close();
  console.log('Seasonal prop drag OK:', overrideHarnessId, result, transitionResult, 'direct prop click retained.');
}

async function fileExists(file) {
  try {
    await access(file);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

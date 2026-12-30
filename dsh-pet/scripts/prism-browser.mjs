// Exercise the shipped browser bundle with the desktop slot and wallpaper contracts.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 800 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://test.local/', route => route.fulfill({ contentType: 'text/html', body: `
    <style>
      body{margin:0}
      [data-composer-seat]{margin:180px auto 20px;max-width:712px;position:relative;--dsh-composer-side-clearance:0px}
      .test_composerStack{display:flex;flex-direction:column;gap:8px}
      .test_homeLayout{display:flex;align-items:center;height:calc(100vh - 80px);position:relative}
      .test_homeLayout [data-composer-seat]{position:static;width:100%;margin:0 auto}
      .test_heroWorkspaceRow{display:flex;gap:4px}
      #dock{display:contents}
      .test_heroWorkspaceRow button{width:102px;height:28px}
      [data-composer-card]{position:relative;height:112px;border-radius:18px;background:#eee}
      [data-pmx-mascot-host],[data-pmx-seasonal-host]{position:absolute;inset:0;pointer-events:none;z-index:22}
      [data-pmx-seasonal-host]{z-index:19}
      [data-composer-mascot-stage],.we-pmx-seasonal-roof{position:absolute;left:0;right:0;bottom:100%;height:64px}
      .we-pmx-mascot-anchor,.we-pmx-seasonal-prop-anchor{position:absolute;bottom:0;width:64px;height:64px}
      .we-pmx-seasonal-prop-anchor{left:84%;transform:translateX(-50%)}
      [data-composer-mascot-button],[data-pmx-seasonal-prop-button]{display:block;width:100%;height:100%;pointer-events:auto}
    </style>
    <main>
      <div data-composer-seat>
        <div class="test_composerStack">
          <div class="test_heroWorkspaceRow"><button>Workspace</button><button>Mode</button></div>
          <div id="dock"></div>
          <div data-composer-card>
            <div data-pmx-mascot-host="1">
              <div data-composer-mascot-stage data-composer-mascot-state="idle">
                <div class="we-pmx-mascot-anchor" style="left:32%">
                  <button data-composer-mascot-button>GPT</button>
                </div>
              </div>
            </div>
            <div data-pmx-seasonal-host="1">
              <div class="we-pmx-seasonal-roof">
                <div class="we-pmx-seasonal-prop-anchor"><button data-pmx-seasonal-prop-button>Snowman</button></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main><div id="panel"></div>` }));
  await page.goto('http://test.local/');
  for (const name of ['react', 'react-dom']) {
    await page.addScriptTag({ path: 'node_modules/' + name + '/umd/' + name + '.production.min.js' });
  }
  await page.evaluate(() => {
    const h = React.createElement;
    const host = {
      registerPanelSection(tab, id, section) {
        if (window.section || tab !== 'appearance' || section.subTab !== 'beta') throw Error('bad registration');
        window.section = section;
      },
      switchRow: (label, checked, onChange) => h('input', { type: 'checkbox', 'aria-label': label, checked, onChange }),
    };
    window.__ModuleLoader__ = { load({ factory }) {
      const mod = factory(id => ({
        react: React,
        'react/jsx-runtime': { jsx: (tag, props, key) => h(tag, key == null ? props : { ...props, key }) },
        'dsh-plugin-wallpaper-engine': host,
      })[id]);
      mod.apply({
        locale: { bind: () => key => key },
        effect: (cb, label) => {
          if (label === 'dsh-pet: wallpaper companions') window.disposePanel = cb();
        },
        get: () => undefined, provide() {},
        slots: {
          inject(name, cb) { for (const _ of cb()) {} },
          register({ id }, component) { if (id === 'pet-prism-companions') window.Stage = component; },
        },
      });
    }};
    document.querySelector('[data-composer-mascot-button]').onclick = () => {
      const layer = document.querySelector('[data-composer-mascot-stage]');
      layer.dataset.composerMascotState = 'pet';
      setTimeout(() => { layer.dataset.composerMascotState = 'idle'; }, 2200);
    };
    for (const control of document.querySelectorAll('.test_heroWorkspaceRow button')) {
      control.onclick = () => { control.dataset.clicks = Number(control.dataset.clicks || 0) + 1; };
    }
  });
  const bundle = await readFile('lib/client.js', 'utf8');
  // Instrument only the test instance to record the events reaching the real canvas rig.
  assert.ok(bundle.includes('rigRef.current = rig;'), 'rig event probe needs updating');
  const instrumented = bundle.replace('rigRef.current = rig;', [
    'rigRef.current = rig;',
    'window.companionRig = rig;',
    'window.events ??= [];',
    'const notify = rig.notify;',
    'rig.notify = (...args) => { window.events.push(args); notify(...args); };',
  ].join('\n'));
  await page.addScriptTag({ content: instrumented });
  assert.deepEqual(errors, [], 'the instrumented client must load without page errors');
  await page.evaluate(() => {
    ReactDOM.createRoot(document.querySelector('#panel')).render(section.render());
    const root = ReactDOM.createRoot(document.querySelector('#dock'));
    window.renderStage = (sessionId = 'test', session = {}) => root.render(React.createElement(Stage, {
      sessionId, session, useProjection: () => ({}),
    }));
    renderStage();
  });
  const enabled = page.getByLabel('pixelCompanionsEnable');
  const roster = page.getByLabel('pixelCompanionsRoster');
  const reduced = page.getByLabel('pixelCompanionsReducedMotion');
  const pet = page.locator('[data-composer-mascot-button]');
  const actors = page.locator('[data-mascot-id]');
  const crabs = page.locator('[data-mini-crab]');
  const anchor = page.locator('.we-pmx-mascot-anchor');
  const stage = page.locator('.dsh-pet-prism-stage');
  const layer = page.locator('[data-composer-mascot-stage]');
  const settleLayout = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const composerBoxes = () => page.locator('.test_heroWorkspaceRow button, [data-composer-card]')
    .evaluateAll(elements => elements.map(el => el.getBoundingClientRect().toJSON()));
  const mascotAnimations = () => anchor.evaluate(el => el.getAnimations({ subtree: true }).length);
  const occupantPositions = () => page.locator('[data-mascot-id], [data-mini-crab], [data-pmx-seasonal-prop-button]')
    .evaluateAll(elements => elements.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.dataset.mascotId || el.dataset.miniCrab || 'snowman', x, y, width, height };
    }));
  const nativeHitErrors = () => page.evaluate(() => {
    // On an overlap the workspace controls take priority, then the wallpaper mascot, then the decoration.
    const controls = [
      ...document.querySelectorAll('.test_heroWorkspaceRow button'),
      document.querySelector('[data-composer-mascot-button]'),
      document.querySelector('[data-pmx-seasonal-prop-button]'),
    ].filter(Boolean);
    const boxes = controls.map(el => ({ el, rect: el.getBoundingClientRect() }));
    const errors = [];
    for (const { rect } of boxes) {
      for (const xRatio of [0.1, 0.5, 0.9]) {
        for (const yRatio of [0.05, 0.5, 0.95]) {
          const x = rect.x + rect.width * xRatio;
          const y = rect.y + rect.height * yRatio;
          const hits = document.elementsFromPoint(x, y);
          // Use browser hit geometry for fractional CSS pixels at the edge of a neighbouring button.
          const expected = controls.find(control => hits.includes(control));
          if (expected !== hits[0] || !expected) errors.push({ expected: expected?.innerText, actual: hits[0]?.className, x, y });
        }
      }
    }
    return errors;
  });
  const visibleActorPoint = () => actors.evaluateAll(elements => {
    for (const actor of elements) {
      const rect = actor.getBoundingClientRect();
      for (const xRatio of [0.5, 0.4, 0.6]) {
        for (const yRatio of [0.8, 0.65, 0.95]) {
          const x = rect.x + rect.width * xRatio;
          const y = rect.y + rect.height * yRatio;
          if (actor.contains(document.elementFromPoint(x, y))) return { id: actor.dataset.mascotId, x, y };
        }
      }
    }
    return null;
  });
  // An extra zero-height item in the flex column still adds an 8px gap.
  const widths = [375, 400, 768, 1440];
  const baseline = new Map();
  await enabled.waitFor();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    baseline.set(width, await composerBoxes());
  }
  await enabled.check();
  await roster.selectOption('quad-minis');
  await actors.first().waitFor();
  assert.equal(await actors.count(), 4);
  assert.equal(await crabs.count(), 3);
  assert.equal(await stage.count(), 1);
  assert.deepEqual(await composerBoxes(), baseline.get(1440), 'enabling companions moved the workspace, mode or card');
  await pet.click();
  await page.waitForFunction(() => events.some(([name]) => name === 'ripple'));
  await page.waitForFunction(() => document.querySelector('.we-pmx-mascot-anchor').getAnimations().length > 0);
  const priorVisit = await anchor.evaluateHandle(el => el.getAnimations()[0]);
  await actors.first().press('Enter');
  assert.equal(await anchor.evaluate((el, previous) => el.getAnimations().some(a => a !== previous), priorVisit), false,
    'a second friend must not interrupt the active game');
  await priorVisit.dispose();
  await anchor.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
  await actors.first().press('Enter');
  assert.ok(await mascotAnimations(), 'a keyboard tap starts a game while the mascot is idle');
  await anchor.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
  const nearest = await visibleActorPoint();
  assert.ok(nearest, 'a visible companion must be available to tap');
  await page.mouse.click(nearest.x, nearest.y);
  assert.ok(await mascotAnimations(), 'pointer tap gets a response');
  await anchor.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished)));
  const dragPoint = await visibleActorPoint();
  assert.ok(dragPoint, 'a visible companion must be available to drag');
  const draggedActor = page.locator('[data-mascot-id="' + dragPoint.id + '"]');
  await page.mouse.move(dragPoint.x, dragPoint.y);
  await page.mouse.down();
  // Let an idle heartbeat run while the pointer is still below the 7px drag threshold.
  await page.mouse.move(dragPoint.x, dragPoint.y - 4);
  const heldTick = await page.evaluate(() => companionRig.getLayoutSnapshot().actors[0].tick);
  await page.waitForFunction(tick => companionRig.getLayoutSnapshot().actors[0].tick > tick, heldTick, { timeout: 1500 });
  assert.equal(await draggedActor.getAttribute('data-dragging'), null);
  assert.equal(await mascotAnimations(), 0, 'holding a companion must block a fresh idle invitation');
  await page.mouse.move(dragPoint.x, dragPoint.y - 32, { steps: 5 });
  assert.equal(await draggedActor.getAttribute('data-dragging'), '1');
  await page.mouse.up();
  assert.equal(await mascotAnimations(), 0, 'drag interrupts the greeting and release is not a tap');
  await reduced.check();
  await page.locator('.dsh-pet-prism-roof[data-ag-cs-motion="off"]').waitFor({ state: 'attached' });
  await actors.first().press('Space');
  assert.equal(await mascotAnimations(), 0, 'reduced motion suppresses hops');

  // The centered home view moves the stack without resizing the seat or card.
  const layoutRoot = page.locator('main');
  await layoutRoot.evaluate(el => el.classList.add('test_homeLayout'));
  let centered;
  for (const [height, inset] of [[800, 0], [850, 0], [640, 0], [640, 200]]) {
    await page.setViewportSize({ width: 1440, height });
    await layoutRoot.evaluate((el, px) => { el.style.paddingLeft = px + 'px'; }, inset);
    await settleLayout();
    const rim = (await composerBoxes())[2];
    const surface = await stage.boundingBox();
    centered ??= rim;
    assert.equal(rim.left - centered.left, inset / 2);
    assert.equal(rim.top - centered.top, (height - 800) / 2);
    assert.equal(rim.width, baseline.get(1440)[2].width, 'the card width should be fixed during recentering');
    assert.ok(Math.abs(surface.x - rim.left) < 1 && Math.abs(surface.y + surface.height * 81 / 84 - rim.top) < 1,
      'companions lost the centered rim at height ' + height + ', left inset ' + inset);
  }
  await layoutRoot.evaluate(el => {
    el.classList.remove('test_homeLayout');
    el.style.paddingLeft = '';
  });
  await page.setViewportSize({ width: 1440, height: 800 });
  await settleLayout();
  assert.deepEqual(await composerBoxes(), baseline.get(1440), 'the composer must recover after the home view');
  for (const width of widths) {
    await page.setViewportSize({ width, height: 800 });
    await settleLayout();
    for (const harness of ['gpt', 'deepseek']) {
      await layer.evaluate((el, id) => { el.dataset.composerMascotHarness = id; }, harness);
      await pet.evaluate((el, id) => { el.textContent = id === 'gpt' ? 'GPT' : 'DeepSeek'; }, harness);
      await settleLayout();
      const occupants = await occupantPositions();
      assert.equal(occupants.length, 8, 'all seven companions and the seasonal prop are mounted');
      const rim = baseline.get(width)[2];
      const start = (await anchor.boundingBox()).x;
      await anchor.evaluate(el => el.classList.add('is-dragging'));
      for (const ratio of [0.05, 0.32, 0.60, 0.795, 0.84, 0.45]) {
        const target = rim.left + ratio * rim.width;
        await anchor.evaluate((el, dx) => { el.style.transform = 'translate3d(' + dx + 'px,0,0)'; }, target - start);
        await settleLayout();
        const label = harness + ' drag at ' + width + ' / ' + ratio;
        const moved = await anchor.boundingBox();
        assert.ok(Math.abs(moved.x - target) < 1 && Math.abs(moved.y + moved.height - rim.top) < 1, label);
        assert.deepEqual(await occupantPositions(), occupants, 'other occupants moved during ' + label);
        assert.deepEqual(await composerBoxes(), baseline.get(width), 'native controls moved during ' + label);
        assert.deepEqual(await nativeHitErrors(), [], 'native click priority failed during ' + label);
      }
      await anchor.evaluate(el => {
        el.style.left = '45%';
        el.style.transform = '';
        el.classList.remove('is-dragging');
      });
      await settleLayout();
      assert.deepEqual(await occupantPositions(), occupants, harness + ' drop at ' + width);
    }
    for (const x of [0.32, 0.485, 0.6, 0.624, 0.84]) {
      await anchor.evaluate((el, x) => el.style.left = x * 100 + '%', x);
      await settleLayout();
      const layout = width + ' / ' + x;
      const boxes = await composerBoxes();
      assert.deepEqual(boxes, baseline.get(width), 'workspace, mode or card moved at ' + layout);
      const rim = boxes[2];
      const surface = await stage.boundingBox();
      assert.ok(Math.abs(surface.x - rim.left) < 1 && Math.abs(surface.x + surface.width - rim.right) < 1,
        'the stage must span the entire card at ' + layout);
      assert.deepEqual(await nativeHitErrors(), [], 'covered controls at ' + layout);
    }
  }
  await page.evaluate(() => renderStage('test', { running: true }));
  await settleLayout();
  await page.evaluate(() => renderStage('test', { running: false, promptError: true }));
  await page.waitForFunction(() => events.some(([name, data]) => name === 'streamDone' && data.error));
  await page.evaluate(() => renderStage('new-session', { running: false }));
  await settleLayout();
  assert.equal(await page.evaluate(() => events.some(([name]) => name === 'aura-complete')), false);

  // With motion paused, a real mouse drag must follow the pointer across both
  // controls and the middle mascot, without moving the snowman or either button.
  await roster.selectOption('r:w1');
  await anchor.evaluate(el => { el.style.left = '45.5%'; });
  await settleLayout();
  assert.equal(await actors.count(), 1);
  const [workspace, , card] = await composerBoxes();
  const snowman = page.locator('[data-pmx-seasonal-prop-button]');
  const snowmanHome = await snowman.boundingBox();
  const mascot = await pet.boundingBox();
  assert.ok(Math.abs(mascot.x + mascot.width / 2 - (card.x + card.width / 2)) < 1);
  const grab = await visibleActorPoint();
  assert.ok(grab, 'the whale must have a visible grab point');
  const start = await actors.boundingBox();
  const grabOffset = grab.x - (start.x + start.width / 2);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  let pointerX = grab.x;
  for (const destination of [card.left + 40, card.right - 40, card.left + 64]) {
    const fromX = pointerX;
    for (let step = 1; step <= 16; step++) {
      pointerX = fromX + (destination + grabOffset - fromX) * step / 16;
      await page.mouse.move(pointerX, grab.y);
      const box = await actors.boundingBox();
      assert.equal(await actors.getAttribute('data-dragging'), '1');
      assert.ok(Math.abs(box.x + box.width / 2 + grabOffset - pointerX) < 2, 'the whale must follow horizontal drag');
      assert.ok(Math.abs(box.y + box.height * 81 / 84 - card.top) < 1, 'the whale must stay on the rim');
      assert.deepEqual(await nativeHitErrors(), [], 'dragging blocked a native control');
      assert.deepEqual(await snowman.boundingBox(), snowmanHome, 'dragging moved the snowman');
    }
  }
  await page.mouse.up();
  assert.deepEqual(await composerBoxes(), baseline.get(1440));
  const draggedCard = await page.locator('[data-composer-card]').boundingBox();
  const droppedActor = await actors.boundingBox();
  const draggedRatio = (droppedActor.x + droppedActor.width / 2 - draggedCard.x) / draggedCard.width;
  for (const width of [650, 712]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(expected => {
      const card = document.querySelector('[data-composer-card]').getBoundingClientRect();
      const stage = document.querySelector('.dsh-pet-prism-stage').getBoundingClientRect();
      return Math.abs(card.width - expected) < 0.1 && Math.abs(stage.width - card.width) < 0.1;
    }, width);
    const card = await page.locator('[data-composer-card]').boundingBox();
    const actor = await actors.boundingBox();
    const ratio = (actor.x + actor.width / 2 - card.x) / card.width;
    assert.ok(Math.abs(ratio - draggedRatio) * card.width <= 2,
      'resizing to ' + width + 'px reset the dragged, card-relative position');
    assert.ok(Math.abs(actor.y + actor.height * 81 / 84 - card.y) <= 1.5,
      'resizing to ' + width + 'px moved the companion off the rim');
  }
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.waitForFunction(() => Math.abs(document.querySelector('[data-composer-card]').getBoundingClientRect().width - 712) < 0.1);

  // Keep the pointer captured while the card changes width, including a card
  // narrower than the pet's unscaled canvas. Inspect the visible body bounds.
  const resizeGrab = await visibleActorPoint();
  assert.ok(resizeGrab, 'the resized pet must remain grabbable');
  await page.mouse.move(resizeGrab.x, resizeGrab.y);
  await page.mouse.down();
  let resizePointerX = resizeGrab.x + 12;
  await page.mouse.move(resizePointerX, resizeGrab.y);
  assert.equal(await actors.getAttribute('data-dragging'), '1');
  for (const width of [264, 96, 712]) {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(expected => {
      const card = document.querySelector('[data-composer-card]').getBoundingClientRect();
      const stage = document.querySelector('.dsh-pet-prism-stage').getBoundingClientRect();
      return Math.abs(card.width - expected) < 0.1 && Math.abs(stage.width - card.width) < 0.1;
    }, width);
    await settleLayout();
    const before = await actors.boundingBox();
    resizePointerX += 4;
    await page.mouse.move(resizePointerX, resizeGrab.y);
    assert.equal(await actors.getAttribute('data-dragging'), '1', 'resizing lost pointer capture');
    const card = await page.locator('[data-composer-card]').boundingBox();
    const actor = await actors.boundingBox();
    const maxX = card.x + card.width - 36 - actor.width / 2;
    assert.ok(Math.abs(actor.x - Math.min(maxX, before.x + 4)) < 1,
      'the next 4px pointer move must use the resized bounds at ' + width + 'px');
    const scale = actor.width / 96;
    assert.ok(actor.x + 25 * scale >= card.x - 1 && actor.x + 71 * scale <= card.x + card.width + 1,
      'the dragged body escaped the ' + width + 'px card');
    assert.ok(Math.abs(actor.y + actor.height - 3 * scale - card.y) <= 1.5,
      'resizing an active drag moved the pet off the rim');
  }
  await page.mouse.up();
  await page.setViewportSize({ width: 1440, height: 800 });
  await settleLayout();
  for (const label of ['Workspace', 'Mode']) {
    const button = page.getByRole('button', { name: label });
    await button.click();
    assert.equal(await button.getAttribute('data-clicks'), '1', label + ' must accept clicks');
  }

  // Follow the unmodified patrol clock, including any game of catch that
  // occurs before the whale sets off. Inspect every rendered frame until it
  // has crossed the gap from Workspace into the far half of Mode.
  const resting = await actors.boundingBox();
  const initialX = resting.x + resting.width / 2;
  assert.ok(initialX > workspace.left && initialX < workspace.right);
  await reduced.uncheck();
  const patrol = await actors.evaluate(async (actor, startX) => {
    const [workspace, mode] = document.querySelectorAll('.test_heroWorkspaceRow button');
    const rim = document.querySelector('[data-composer-card]').getBoundingClientRect().top;
    const target = mode.getBoundingClientRect().left + mode.offsetWidth / 2;
    const deadline = performance.now() + 20000;
    let x = startX;
    let walkingFrames = 0;
    let maxStep = 0;
    let maxGap = 0;
    while (x < target && performance.now() < deadline) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const rect = actor.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      maxStep = Math.max(maxStep, Math.abs(cx - x));
      maxGap = Math.max(maxGap, Math.abs(rect.bottom - 3 * rect.height / 84 - rim));
      if (cx !== x && companionRig.getLayoutSnapshot().actors[0]?.pose === 'walk') walkingFrames++;
      x = cx;
      for (const control of [workspace, mode]) {
        const box = control.getBoundingClientRect();
        if (x >= box.left && x < box.right && !control.contains(document.elementFromPoint(x, box.top + box.height / 2))) {
          throw Error(control.innerText + ' blocked during patrol');
        }
      }
    }
    return { crossed: x >= target, walkingFrames, maxStep, maxGap };
  }, initialX);
  assert.ok(patrol.crossed && patrol.walkingFrames > 5, 'autonomous patrol must walk from Workspace into Mode: ' + JSON.stringify(patrol));
  assert.ok(patrol.maxGap < 1 && patrol.maxStep < 12, 'patrol must follow the rim smoothly: ' + JSON.stringify(patrol));
  await reduced.check();
  await page.locator('[data-pmx-seasonal-host]').evaluate(el => el.remove());
  await page.locator('.test_heroWorkspaceRow').evaluate(el => el.remove());
  await page.locator('[data-pmx-mascot-host]').evaluate(el => el.remove());
  await settleLayout();
  await roster.selectOption('quad-minis');
  await crabs.nth(2).waitFor();
  const onRim = await crabs.evaluateAll(elements => {
    const rim = document.querySelector('[data-composer-card]').getBoundingClientRect().top;
    return elements.every(el => {
      const rect = el.getBoundingClientRect();
      const below = document.elementFromPoint(rect.left + rect.width / 2, rim + 1);
      return Math.abs(rect.bottom - rim) < 1 && below?.matches('[data-composer-card]');
    });
  });
  assert.ok(onRim, 'on an unobstructed rim crabs must sit on the card and leave it clickable');
  await enabled.uncheck();
  assert.equal(await actors.count(), 0);
  assert.ok(await page.evaluate(() => { disposePanel(); return section.render() === null && !section.isActive(); }));
  await page.addScriptTag({ content: bundle });
  assert.ok(await page.evaluate(() => Boolean(section.render())), 'hot reload reuses the existing wallpaper section');
  assert.deepEqual(errors, []);
  console.log('Browser OK: 20 layouts, full-width drag, button priority, independent mascots, sessions and reload.', patrol);
} finally {
  await browser.close();
}

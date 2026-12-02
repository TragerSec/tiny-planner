// Broad visual audit: real Chromium with the local Obsidian API harness.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { build } = require('esbuild');
const { chromium } = require('playwright');
const { createStaticHandler } = require('./static-server.cjs');
const root = path.resolve(__dirname, '..');
(async () => {
  await build({
    entryPoints: ['tests/browser-mock.js'],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    outfile: '.test-build/browser-mock.js',
  });
  await build({
    stdin: {
      contents: "export * from './src/ui/modals'; export {taskItem} from './src/core/selectors';",
      resolveDir: root,
    },
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'tpAudit',
    external: ['obsidian'],
    outfile: '.test-build/design-bridge.js',
  });
  const theme =
    require('./browser-theme.cjs') +
    `
    .setting-item{display:flex;align-items:center;gap:16px;padding:16px 0;border-bottom:1px solid var(--background-modifier-border)}
    .setting-item-info{flex:1;min-width:0}.setting-item-description{font-size:12px;color:var(--text-muted);margin-top:5px}
    .setting-item-control{display:flex;gap:8px;align-items:center;flex-shrink:0}
    .audit-settings{padding:24px;width:min(700px,100%);margin:auto}
    .tp-checklist input[type=checkbox]:checked::after{content:'';position:absolute;top:40%;left:60%;width:2px;height:2px;background:white}
    @media(max-width:600px){.setting-item{flex-wrap:wrap}.setting-item-control{width:100%}}
  `;
  const serve = createStaticHandler(root, theme);
  const referenceRoot = process.env.TP_VISUAL_BUILD_DIR;
  const serveReference = referenceRoot ? createStaticHandler(referenceRoot, theme) : null;
  const server = http.createServer((req, res) => {
    const asset = req.url?.split('?')[0];
    if (serveReference && (asset === '/main.js' || asset === '/styles.css'))
      serveReference(req, res);
    else serve(req, res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  let browser;
  const results = [],
    errors = [];
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.TP_CHROMIUM_EXECUTABLE,
      args: process.env.TP_CHROMIUM_ARGS
        ? JSON.parse(process.env.TP_CHROMIUM_ARGS)
        : ['--no-sandbox'],
    });
    const page = await browser.newPage({
      viewport: { width: 1440, height: 1000 },
      timezoneId: 'UTC',
    });
    await page.addInitScript(() => {
      const OriginalDate = Date;
      window.Date = class extends OriginalDate {
        constructor(...args) {
          super(...(args.length ? args : ['2026-11-24T12:00:00Z']));
        }
        static now() {
          return new OriginalDate('2026-11-24T12:00:00Z').valueOf();
        }
      };
    });
    const visualOutput = process.env.TP_VISUAL_OUTPUT || '.test-build/visual-reference';
    const baseline = process.env.TP_VISUAL_BASELINE;
    fs.mkdirSync(visualOutput, { recursive: true });
    const compare = async (name, selector) => {
      await page.evaluate(() => document.fonts.ready);
      const file = name + '.png';
      const current = await page.locator(selector).screenshot({
        path: path.join(visualOutput, file),
        animations: 'disabled',
        caret: 'hide',
      });
      if (baseline)
        assert.ok(
          current.equals(fs.readFileSync(path.join(baseline, file))),
          'Visual baseline differs: ' + file,
        );
    };
    page.on('pageerror', (e) => errors.push(e.message));
    const inspect = async (name, selector) => {
      const metrics = await page.locator(selector).evaluate((node) => {
        const r = node.getBoundingClientRect();
        const controls = [...node.querySelectorAll('button,input,textarea,[role=combobox]')].filter(
          (n) =>
            n.getClientRects().length &&
            !n.closest('[hidden]') &&
            n.getAttribute('aria-hidden') !== 'true',
        );
        const context = document.createElement('canvas').getContext('2d');
        const clippedDates = controls
          .filter((n) => n.matches('input.tp-date, input.tp-time'))
          .filter((n) => {
            const style = getComputedStyle(n);
            context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
            if ('letterSpacing' in context)
              context.letterSpacing =
                style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
            const available =
              n.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
            return context.measureText(n.value || n.placeholder).width > available + 1;
          })
          .map((n) => n.outerHTML.slice(0, 250));
        return {
          clippedDates,
          horizontalOverflow: node.scrollWidth > node.clientWidth + 1,
          viewportOverflow: r.left < -1 || r.right > innerWidth + 1,
          unnamed: controls
            .filter(
              (n) =>
                !(
                  n.getAttribute('aria-label') ||
                  n.getAttribute('aria-labelledby') ||
                  n.textContent ||
                  n.title ||
                  [...(n.labels || [])].map((l) => l.textContent).join('')
                ).trim(),
            )
            .map((n) => n.outerHTML.slice(0, 240)),
          clippedButtons: controls
            .filter(
              (n) =>
                n.tagName === 'BUTTON' &&
                !n.matches('.tp-task-title,.tp-board-title,.tp-select-trigger,.tp-nav-button') &&
                n.scrollWidth > n.clientWidth + 2,
            )
            .map((n) => n.outerHTML.slice(0, 200)),
        };
      });
      results.push({ name, ...metrics });
      assert.deepEqual(metrics.clippedDates, [], name + ': clipped date or time');
      assert.equal(metrics.horizontalOverflow, false, name + ': horizontal overflow');
      assert.equal(metrics.viewportOverflow, false, name + ': viewport overflow');
      assert.deepEqual(metrics.clippedButtons, [], name + ': clipped buttons');
    };
    for (const language of ['ru', 'en'])
      for (const theme of ['dark', 'light'])
        for (const width of [320, 600, 1100, 1440]) {
          const name = `${language}-${theme}-${width}`;
          await page.setViewportSize({ width, height: 1000 });
          await page.goto('http://127.0.0.1:' + server.address().port);
          await page.waitForFunction(() => window.ready);
          await page.addScriptTag({ path: '.test-build/design-bridge.js' });
          await page.addStyleTag({
            content: `
              :is(.theme-dark, .theme-light) .modal input[type='checkbox'] { min-height: 36px; }
              :is(.theme-dark, .theme-light) .modal input[type='text']:focus {
                box-shadow: inset 0 0 0 1px var(--interactive-accent);
                outline: 1px solid var(--interactive-accent);
              }
            `,
          });
          await page.evaluate(
            async ({ language, theme }) => {
              document.body.className = 'theme-' + theme;
              if (theme === 'light')
                for (const [k, v] of Object.entries({
                  '--background-primary': '#fff',
                  '--background-secondary': '#f6f6f6',
                  '--text-normal': '#222',
                  '--text-muted': '#666',
                  '--text-faint': '#777',
                  '--background-modifier-border': '#ddd',
                  '--background-modifier-hover': '#eee',
                }))
                  document.documentElement.style.setProperty(k, v);
              window.tp.plugin.settings.language = language;
              window.tp.plugin.settings.uiScalePercent = 115;
              for (const [title, status, amount, currency] of [
                ['A long payment name to check wrapping and row alignment', 'done', 1250.5, 'USD'],
                ['Upcoming charge', 'todo', 150, 'EUR'],
              ]) {
                await window.tp.plugin.service.createTask({
                  title,
                  status,
                  amount,
                  currency,
                  kind: 'payment',
                  minutes: 0,
                  priority: 'normal',
                  project: '',
                  due: '',
                  recurrence: '',
                  scheduled: '2026-11-24',
                  paidOn: status === 'done' ? '2026-11-24' : undefined,
                });
              }
              window.tp.view.rebuild();
            },
            { language, theme },
          );
          for (const tab of [
            'today',
            'calendar',
            'inbox',
            'upcoming',
            'projects',
            'subscriptions',
            'payments',
            'statistics',
            'kanban',
            'manualTab',
          ]) {
            await page.evaluate((tab) => {
              window.tp.view.navigate(tab);
              if (tab === 'statistics') {
                window.tp.view.statsMode = 'business';
                window.tp.view.rebuild();
              }
            }, tab);
            await page.evaluate(
              () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
            );
            await inspect(`${name}-${tab}`, '.tp-host');
            if (tab === 'statistics') {
              await page.locator('[data-stats-mode=finance]').click();
              await inspect(`${name}-finances`, '.tp-host');
              assert.equal(
                await page.locator('.tp-finance-currency[data-currency=USD]').count(),
                1,
              );
              assert.equal(
                await page.locator('.tp-finance-currency[data-currency=EUR]').count(),
                0,
              );
            }
            if (tab === 'payments') {
              await page.locator('[data-expense-mode=payments]').click();
              await inspect(`${name}-ledger`, '.tp-host');
              const rows = await page
                .locator('.tp-expense-ledger .tp-expense-record:has(> button:nth-child(4))')
                .evaluateAll((nodes) =>
                  nodes.map((node) => {
                    const [, body, total, action] = [...node.children].map((n) =>
                      n.getBoundingClientRect(),
                    );
                    return (
                      body.right <= total.left + 1 &&
                      total.right <= action.left + 1 &&
                      Math.abs((total.top + total.bottom) / 2 - (action.top + action.bottom) / 2) <
                        1
                    );
                  }),
                );
              assert.equal(rows.length, 2);
              assert.ok(rows.every(Boolean), name + ': misaligned payment amounts or actions');
              assert.equal(await page.locator('.tp-finance-actions button').count(), 1);
            }
            if (tab === 'calendar') {
              await page.evaluate(() => {
                window.tp.view.calendarDetailed = true;
                window.tp.view.rebuild();
              });
              await inspect(`${name}-calendar-details`, '.tp-host');
              assert.equal(await page.locator('.tp-card-menu[open]').count(), 0);
              await page.evaluate(() => {
                window.tp.view.calendarDetailed = false;
                window.tp.view.rebuild();
              });
            }
            if (tab === 'calendar' && [320, 1440].includes(width))
              await compare(name + '-calendar', '.tp-host');
            if (width === 320)
              await page.screenshot({ path: `.test-build/audit-${name}-${tab}.png` });
          }
          for (const form of [
            'batch',
            'review',
            'progress',
            'blocker-progress',
            'task',
            'task-filled',
            'task-edit',
            'payment',
            'payment-edit',
            'area',
            'project',
            'goal-result',
            'subscription',
            'charge',
            'move',
            'plan',
            'jump',
            'delete',
            'delete-repeat',
            'delete-project',
            'delete-area',
            'import',
          ]) {
            await page.evaluate((form) => {
              const { plugin } = window.tp,
                s = plugin.repo.snapshot(),
                a = window.tpAudit;
              const task = s.tasks.find((t) => t.kind === 'task'),
                subscription = s.tasks.find((t) => t.kind === 'subscription');
              const payment = s.tasks.find((t) => t.kind === 'payment' && t.status === 'done');
              const repeatTask = s.tasks.find((t) => t.kind === 'task' && t.recurrence);
              const repeatItem = a.taskItem(repeatTask, '2026-11-24');
              const item = a.taskItem(task, '2026-10-23');
              const progress = (kind) =>
                new a.ChecklistProgressModal(
                  plugin,
                  {
                    ...item,
                    recurring: false,
                    key: '',
                    task: {
                      ...task,
                      [kind]: [
                        { id: 'one', title: 'Review the draft', done: false },
                        { id: 'two', title: 'Check the final version for errors', done: true },
                      ],
                    },
                  },
                  kind,
                );
              const forms = {
                batch: () => new a.InboxBatchModal(plugin, [task], () => {}),
                review: () => new a.WeeklyReviewModal(plugin, s.tasks),
                progress: () => progress('checklist'),
                'blocker-progress': () => progress('blockers'),
                task: () => new a.TaskModal(plugin),
                'task-filled': () =>
                  new a.TaskModal(plugin, undefined, {
                    title: 'Long title '.repeat(30),
                    description: 'Description paragraph. '.repeat(80),
                    scheduled: '2026-10-23',
                    recurrence: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH',
                    checklist: [
                      {
                        id: 'review',
                        title: 'Compare providers and get a written quote before signing up.',
                        done: true,
                      },
                      { id: 'doctor', title: 'Choose a doctor', done: false },
                    ],
                  }),
                'task-edit': () => new a.TaskModal(plugin, repeatItem),
                payment: () => new a.PaymentModal(plugin),
                'payment-edit': () => new a.PaymentModal(plugin, a.taskItem(payment, '2026-11-24')),
                area: () => new a.EntityModal(plugin, 'area'),
                project: () =>
                  new a.EntityModal(plugin, 'project', {
                    ...s.projects[0],
                    result: 'Recorded result. '.repeat(80),
                  }),
                'goal-result': () => new a.EntityModal(plugin, 'project', s.projects[0], true),
                subscription: () => new a.SubscriptionModal(plugin, subscription),
                charge: () => new a.ChargeModal(plugin, subscription),
                move: () => new a.MoveModal(plugin, item),
                plan: () => new a.MoveModal(plugin, item, true),
                jump: () => new a.CalendarJumpModal(plugin, '2026-10-23', () => {}),
                delete: () => new a.DeleteModal(plugin, item),
                'delete-repeat': () => new a.DeleteModal(plugin, repeatItem),
                'delete-project': () => new a.DeleteEntityModal(plugin, 'project', s.projects[0]),
                'delete-area': () => new a.DeleteEntityModal(plugin, 'area', s.areas[0]),
                import: () => new a.ImportModal(plugin),
              };
              window.auditModal = forms[form]();
              window.auditModal.open();
              for (const d of document.querySelectorAll('.tp-modal details')) d.open = true;
            }, form);
            await inspect(`${name}-${form}`, '.tp-modal');
            if (form === 'task' || form === 'task-filled') {
              for (const kind of ['checklist', 'blockers']) {
                const composer = page.locator(
                  `[data-section=${kind}] .tp-checklist-composer input`,
                );
                await composer.fill('Draft');
                const styles = await composer.evaluate((input) => {
                  const inner = getComputedStyle(input);
                  const outer = getComputedStyle(input.parentElement);
                  return {
                    active: input === input.ownerDocument.activeElement,
                    innerShadow: inner.boxShadow,
                    innerOutline: inner.outlineStyle,
                    innerBorder: inner.borderInlineStartWidth,
                    outerRing: outer.boxShadow !== 'none',
                  };
                });
                assert.deepEqual(styles, {
                  active: true,
                  innerShadow: 'none',
                  innerOutline: 'none',
                  innerBorder: '0px',
                  outerRing: true,
                });
                await composer.fill('');
              }
            }
            if (form === 'task' && width === 320) {
              await page.evaluate(() =>
                document.documentElement.style.setProperty('--font-interface', 'Arial, sans-serif'),
              );
              const boxFits = async (popup, height) => {
                await popup.evaluate((node, height) => {
                  const { top, bottom, left, right } = node.getBoundingClientRect();
                  if (top < 7 || bottom > height - 7 || left < 7 || right > innerWidth - 7)
                    throw Error('Popup exceeds the visual viewport');
                }, height);
              };
              const calendar = page.locator('.tp-date-control .tp-picker-popup').first();
              const dateTrigger = page.locator('.tp-date-picker-button').first();
              await dateTrigger.click();
              await boxFits(calendar, 1000);
              assert.equal(
                await calendar
                  .locator('.tp-picker-day')
                  .first()
                  .evaluate((node) => getComputedStyle(node).fontFamily),
                await page
                  .locator('.tp-modal h2')
                  .evaluate((node) => getComputedStyle(node).fontFamily),
              );
              await page.setViewportSize({ width, height: 245 });
              await page.waitForFunction(() => {
                const calendar = document.querySelector('.tp-picker-popup:popover-open');
                return calendar?.getBoundingClientRect().bottom <= 237;
              });
              await boxFits(calendar, 245);
              assert.ok(await calendar.evaluate((node) => node.scrollHeight > node.clientHeight));
              await page.keyboard.press('Escape');
              assert.equal(await dateTrigger.getAttribute('aria-expanded'), 'false');
              await page.setViewportSize({ width, height: 1000 });

              const clock = page.locator('.tp-clock-popup');
              const clockTrigger = page.locator('.tp-time-picker-button');
              await clockTrigger.click();
              await boxFits(clock, 1000);
              const hours = clock.locator('.tp-select-trigger').first();
              await hours.press('End');
              assert.equal(await page.locator('.tp-select-panel:popover-open').count(), 1);
              await page.keyboard.press('Enter');
              assert.equal(await clock.locator('select').first().inputValue(), '23');
              await page.keyboard.press('Escape');
              assert.equal(await clockTrigger.getAttribute('aria-expanded'), 'false');
              assert.equal(await page.locator('.tp-picker-popup:popover-open').count(), 0);
              await page.evaluate(() =>
                document.documentElement.style.removeProperty('--font-interface'),
              );
            }
            if (form === 'progress' || form === 'blocker-progress') {
              await page.keyboard.press('Tab');
              const checks = page.locator('.tp-progress-step input');
              await checks.first().focus();
              const rows = await checks.evaluateAll((inputs) =>
                inputs.map((input) => {
                  const mark = input.nextElementSibling;
                  const title = mark.nextElementSibling;
                  const box = mark.getBoundingClientRect();
                  const lineCenter =
                    title.getBoundingClientRect().top +
                    parseFloat(getComputedStyle(title).lineHeight) / 2;
                  return {
                    hiddenInput: getComputedStyle(input).opacity === '0',
                    size: [box.width, box.height],
                    aligned: Math.abs(box.top + box.height / 2 - lineCenter) < 1,
                    focusRing: getComputedStyle(mark).outlineStyle !== 'none',
                    checkVisible: getComputedStyle(mark.querySelector('svg')).display !== 'none',
                    struck: getComputedStyle(title).textDecorationLine === 'line-through',
                  };
                }),
              );
              assert.deepEqual(rows, [
                {
                  hiddenInput: true,
                  size: [16, 16],
                  aligned: true,
                  focusRing: true,
                  checkVisible: false,
                  struck: false,
                },
                {
                  hiddenInput: true,
                  size: [16, 16],
                  aligned: true,
                  focusRing: false,
                  checkVisible: true,
                  struck: true,
                },
              ]);
            }
            if (['task', 'project'].includes(form) && [320, 1440].includes(width))
              await compare(name + '-' + form, '.tp-modal');
            if (form === 'project') {
              const result = page.locator('.tp-result');
              await result.scrollIntoViewIfNeeded();
              const overlap = await result.evaluate((node) => {
                const r = node.getBoundingClientRect(),
                  f = document.querySelector('.tp-modal-actions').getBoundingClientRect();
                return (
                  Math.max(r.top, f.top) < Math.min(r.bottom, f.bottom) &&
                  Math.max(r.left, f.left) < Math.min(r.right, f.right)
                );
              });
              assert.equal(overlap, false, name + ': result hidden behind footer');
              await page.screenshot({ path: `.test-build/audit-${name}-result.png` });
            }
            if (form === 'task-filled') {
              const notes = page.locator('.tp-description');
              assert.ok(await notes.evaluate((node) => node.scrollHeight > node.clientHeight));
              assert.equal(
                await notes.evaluate((node) => getComputedStyle(node).overflowY),
                'auto',
              );
              assert.equal(await notes.count(), 1);
              const steps = page.locator('.tp-checklist-title');
              assert.equal(await steps.count(), 2);
              const fields = await steps.evaluateAll((nodes) =>
                nodes.map((node) => ({
                  height: node.getBoundingClientRect().height,
                  clipped:
                    node.scrollWidth > node.clientWidth + 1 ||
                    node.scrollHeight > node.clientHeight + 1,
                })),
              );
              assert.ok(
                fields.every(({ clipped }) => !clipped),
                name + ': clipped subtask',
              );
              if (width === 320) assert.ok(fields[0].height > fields[1].height);
              const check = page.locator('.tp-checklist-step').first().getByRole('checkbox');
              const appearance = () =>
                check.evaluate((input) => {
                  const mark = input.nextElementSibling;
                  const icon = mark.querySelector('svg');
                  const title = input.closest('li').querySelector('textarea');
                  const style = getComputedStyle(title);
                  const legend = input.closest('fieldset').querySelector('legend');
                  const box = mark.getBoundingClientRect();
                  const glyph = icon.getBoundingClientRect();
                  const offset = (outerStart, outerSize, innerStart, innerSize) =>
                    Math.abs(outerStart + outerSize / 2 - innerStart - innerSize / 2);
                  return {
                    muted: style.color === getComputedStyle(legend).color,
                    hiddenInput: getComputedStyle(input).opacity === '0',
                    visibleIcon: glyph.width > 0,
                    centered:
                      offset(box.left, box.width, glyph.left, glyph.width) < 1 &&
                      offset(box.top, box.height, glyph.top, glyph.height) < 1,
                    completed:
                      style.textDecorationLine === 'line-through' &&
                      style.textDecorationThickness === '1px',
                  };
                });
              assert.deepEqual(await appearance(), {
                muted: true,
                hiddenInput: true,
                visibleIcon: true,
                centered: true,
                completed: true,
              });
              await check.focus();
              await check.press('Space');
              assert.equal(await check.isChecked(), false);
              const unchecked = await appearance();
              assert.equal(unchecked.visibleIcon, false);
              assert.equal(unchecked.completed, false);
              assert.equal(unchecked.muted, false);
              await check.press('Space');
              assert.equal(await check.isChecked(), true);
              const weekdays = await page.locator('.tp-repeat-days label').evaluateAll((nodes) =>
                nodes.map((node) => {
                  const { top, width } = node.getBoundingClientRect();
                  return { top, width };
                }),
              );
              assert.equal(weekdays.length, 7);
              assert.ok(weekdays.every(({ width }) => Math.abs(width - weekdays[0].width) < 1));
              assert.equal(new Set(weekdays.map(({ top }) => top)).size, width === 320 ? 2 : 1);
              await page.locator('.tp-modal-actions').scrollIntoViewIfNeeded();
            }
            if (language === 'ru' || ['task', 'project', 'subscription', 'import'].includes(form))
              await page.screenshot({ path: `.test-build/audit-${name}-${form}.png` });
            await page.evaluate(() => window.auditModal.close());
          }
          await page.evaluate(() => {
            window.tp.view.contentEl.hidden = true;
            const settings = window.tp.plugin.settingTabs[0];
            settings.display();
            settings.containerEl.classList.add('audit-settings');
            document.body.append(settings.containerEl);
          });
          await inspect(name + '-settings', '.tp-settings');
          assert.equal(await page.locator('.tp-settings input:not([type=search])').count(), 6);
          assert.equal(await page.locator('.tp-settings .tp-hotkey-field').count(), 4);
          assert.equal(await page.locator('.tp-settings-group').count(), 3);
          const dateFits = await page
            .locator('.tp-settings select')
            .nth(1)
            .evaluate((native) => {
              const value = native.parentElement.querySelector('.tp-select-value');
              return (
                getComputedStyle(value).whiteSpace === 'nowrap' &&
                value.scrollWidth <= value.clientWidth + 1
              );
            });
          assert.equal(dateFits, true, name + ': date format is clipped');

          await page.screenshot({ path: `.test-build/audit-${name}-settings.png` });
        }
    fs.writeFileSync('.test-build/design-audit.json', JSON.stringify({ results, errors }, null, 2));
    assert.deepEqual(errors, []);
    const unnamed = results.filter((r) => r.unnamed.length);
    assert.deepEqual(unnamed, [], 'All visible controls must have accessible names');
    console.log(
      `PASS ${results.length} design scenes: pages, forms, popovers and settings; RU/EN, light/dark, 320/600/1100/1440px, 115% scale; overlap, clipping, accessible names and themed checklist controls`,
    );
  } finally {
    await browser?.close();
    await new Promise((r) => server.close(r));
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

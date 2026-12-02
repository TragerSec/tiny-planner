const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { build } = require('esbuild');
const { chromium } = require('playwright');
const { createStaticHandler } = require('./static-server.cjs');

const root = path.resolve(__dirname, '..');
(async () => {
  await build({
    entryPoints: [path.join(__dirname, 'browser-mock.js')],
    bundle: true,
    platform: 'browser',
    format: 'iife',
    outfile: path.join(root, '.test-build/browser-mock.js'),
  });
  const server = http.createServer(createStaticHandler(root, require('./browser-theme.cjs')));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.TP_CHROMIUM_EXECUTABLE,
      args: process.env.TP_CHROMIUM_ARGS
        ? JSON.parse(process.env.TP_CHROMIUM_ARGS)
        : ['--no-sandbox'],
    });
    const errors = [];
    for (const [width, language, theme] of [
      [1440, 'en', 'dark'],
      [390, 'en', 'dark'],
      [320, 'ru', 'light'],
    ]) {
      const page = await browser.newPage({ viewport: { width, height: 950 }, timezoneId: 'UTC' });
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        const Original = window.Date;
        window.Date = class extends Original {
          constructor(...args) {
            super(...(args.length ? args : ['2026-10-02T12:00:00Z']));
          }
          static now() {
            return new Original('2026-10-02T12:00:00Z').valueOf();
          }
        };
      });
      await page.goto('http://127.0.0.1:' + server.address().port);
      await page.waitForFunction(() => window.ready);
      await page.evaluate(
        async ({ theme, language }) => {
          const { plugin, view } = window.tp;
          document.body.className = 'theme-' + theme;
          if (theme === 'light')
            for (const [key, value] of Object.entries({
              '--background-primary': '#fff',
              '--background-secondary': '#f4f4f4',
              '--text-normal': '#222',
              '--text-muted': '#666',
              '--background-modifier-border': '#ddd',
            }))
              document.documentElement.style.setProperty(key, value);
          plugin.settings.language = language;
          const goal = plugin.repo
            .snapshot()
            .projects.find((project) => project.title.includes('Household'));
          await plugin.service.createNote('project', 'AAA deferred goal', {
            area: goal.area,
            status: 'backlog',
          });
          await plugin.service.createNote('project', 'ZZZ active goal', {
            area: goal.area,
            status: 'in-progress',
          });
          const base = {
            project: goal.path,
            kind: 'task',
            recurrence: '',
            priority: 'normal',
            due: '',
            minutes: 0,
          };
          await plugin.service.createTask({
            ...base,
            title: 'Smoke undated with goal',
            scheduled: '',
            checklist: [
              { id: 'one', title: 'First step', done: true },
              { id: 'two', title: 'Second step', done: false },
              { id: 'three', title: 'Third step', done: false },
            ],
          });
          await plugin.service.createTask({ ...base, title: 'Smoke stays undated', scheduled: '' });
          await plugin.service.createTask({
            ...base,
            title: 'Smoke overdue',
            scheduled: '2026-09-29',
          });
          await plugin.service.createTask({
            ...base,
            title: 'Smoke paid expense',
            scheduled: '2026-10-02',
            paidOn: '2026-10-02',
            kind: 'payment',
            currency: 'EUR',
            amount: 30,
            status: 'done',
          });
          view.navigate('inbox');
        },
        { theme, language },
      );
      const nav = (tab) => page.locator('.tp-nav [data-tab=' + tab + ']');
      const main = page.locator('.tp-main');
      const noOverflow = () =>
        page.locator('.tp-host').evaluate((n) => n.scrollWidth <= n.clientWidth + 1);
      assert.deepEqual(
        await page.locator('.tp-nav [data-tab]').evaluateAll((n) => n.map((b) => b.dataset.tab)),
        ['inbox', 'today', 'calendar', 'projects', 'payments', 'statistics'],
      );
      assert.equal(await page.locator('.tp-quick').count(), 0);
      assert.equal(await page.locator('.tp-header .mod-cta').count(), 1);
      if (width === 1440) {
        await page.evaluate(() => {
          const settings = window.tp.plugin.settingTabs[0];
          settings.display();
          document.body.append(settings.containerEl);
        });
        const settings = page.locator('.tp-settings');
        const hotkeys = settings.locator('.tp-hotkey-field');
        for (const [index, key] of ['J', 'K', 'M', 'L'].entries()) {
          await hotkeys.nth(index).press('Control+Alt+Key' + key);
          assert.equal(await hotkeys.nth(index).inputValue(), 'Ctrl+Alt+' + key);
        }
        await hotkeys.nth(1).press('Control+Alt+KeyJ');
        assert.equal(await hotkeys.nth(1).inputValue(), 'Ctrl+Alt+K');
        await settings.evaluate((n) => n.remove());
        await page.keyboard.press('Control+Alt+KeyJ');
        const capture = page.locator('.tp-modal');
        await capture.locator('input[type=text]').first().fill('Shortcut capture');
        await capture
          .locator('[data-section=checklist] .tp-checklist-composer input')
          .fill('Step entered immediately');
        assert.equal(
          await capture.locator('[data-section=options]').evaluate((n) => n.open),
          false,
        );
        await capture.locator('button[type=submit]').click();
        const task = main.locator('.tp-task').filter({ hasText: 'Shortcut capture' });
        const taskTitle = task.locator('.tp-task-title');
        await taskTitle.press('Control+Alt+KeyK');
        await capture.locator('.tp-checklist-title').waitFor();
        assert.equal(
          await capture.locator('.tp-checklist-title').inputValue(),
          'Step entered immediately',
        );
        await capture.getByRole('button', { name: 'Cancel' }).click();
        await taskTitle.press('Control+Alt+KeyL');
        await capture.locator('.tp-move-form').waitFor();
        await page.keyboard.press('Escape');
        await taskTitle.press('Control+Alt+KeyM');
        await task.waitFor({ state: 'detached' });
        assert.equal(
          await page.evaluate(
            () =>
              window.tp.plugin.repo.snapshot().tasks.find((t) => t.title === 'Shortcut capture')
                .status,
          ),
          'done',
        );
      }
      const inbox = main.locator('.tp-task').filter({ hasText: 'Smoke undated with goal' });
      const checkProgress = async (surface, completed) => {
        const meter = surface.locator('.tp-checklist-progress');
        await meter.waitFor();
        assert.equal(await meter.getAttribute('aria-valuemax'), '3');
        assert.equal(await meter.getAttribute('aria-valuenow'), String(completed));
        assert.equal(await meter.textContent(), '');
        assert.match(await meter.evaluate((n) => getComputedStyle(n).maskImage), /repeating/);
      };
      await checkProgress(inbox, 1);
      const inboxMenu = inbox.locator('.tp-inbox-menu');
      const beforeMenu = await inbox.boundingBox();
      await inboxMenu.locator('summary').click();
      const afterMenu = await inbox.boundingBox();
      assert.equal(afterMenu.height, beforeMenu.height);
      assert.equal(await inboxMenu.locator('summary').evaluate((n) => n.parentElement.open), true);
      await page.locator('.tp-inbox-group h2').first().click();
      assert.equal(await inboxMenu.evaluate((n) => n.open), false);
      await inbox.locator('.tp-task-title').click();
      const dialog = page.locator('.tp-modal');
      assert.equal(await dialog.locator('[data-field=plannedMinutes]').count(), 0);
      await dialog.locator('.tp-task-fields .tp-time-control').waitFor();
      assert.equal(await dialog.locator('.tp-task-fields .tp-date:visible').count(), 2);
      const editorProgress = dialog.locator('[data-section=checklist] [role=progressbar]');
      await dialog.getByRole('checkbox', { name: 'Second step' }).check();
      assert.equal(await editorProgress.getAttribute('aria-valuenow'), '2');
      const checklist = dialog.locator('[data-section=checklist]');
      const grip = checklist.locator('.tp-checklist-grip').first();
      const lastStep = checklist.locator('.tp-checklist-title').last();
      if (width === 320) {
        await grip.focus();
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('ArrowDown');
        assert.equal(
          await checklist
            .locator('.tp-checklist-grip')
            .last()
            .evaluate((n) => n === document.activeElement),
          true,
        );
      } else {
        await lastStep.scrollIntoViewIfNeeded();
        const start = await grip.boundingBox();
        const end = await lastStep.boundingBox();
        const origin = { x: start.x + start.width / 2, y: start.y + start.height / 2 };
        const destination = { x: end.x + end.width / 2, y: end.y + end.height * 0.75 };
        if (width === 390) {
          const client = await page.context().newCDPSession(page);
          await client.send('Emulation.setTouchEmulationEnabled', { enabled: true });
          await client.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [origin],
          });
          await client.send('Input.dispatchTouchEvent', {
            type: 'touchMove',
            touchPoints: [destination],
          });
          await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await client.send('Emulation.setTouchEmulationEnabled', { enabled: false });
          await client.detach();
        } else {
          await page.mouse.move(origin.x, origin.y);
          await page.mouse.down();
          await page.mouse.move(destination.x, destination.y, { steps: 8 });
          assert.equal(await checklist.locator('.tp-drop-after').count(), 1);
          await page.mouse.up();
        }
      }
      assert.deepEqual(
        await checklist
          .locator('textarea')
          .evaluateAll((fields) => fields.map((field) => field.value)),
        ['Second step', 'Third step', 'First step'],
      );
      const blockers = dialog.locator('[data-section=blockers]');
      const blockerInput = blockers.locator('.tp-checklist-composer input');
      for (const title of ['Waiting on provider', 'Awaiting approval']) {
        await blockerInput.fill(title);
        await blockerInput.press('Enter');
      }
      const blockerMeter = blockers.getByRole('progressbar');
      assert.equal(await blockerMeter.getAttribute('aria-valuenow'), '2');
      await blockers.getByRole('checkbox', { name: /Waiting on provider/ }).check();
      assert.equal(await blockerMeter.getAttribute('aria-valuenow'), '1');
      assert.equal(await editorProgress.getAttribute('aria-valuenow'), '2');
      await dialog.locator('button[type=submit]').click();
      await dialog.waitFor({ state: 'detached' });
      await checkProgress(inbox, 2);
      assert.deepEqual(
        await page.evaluate(() =>
          window.tp.plugin.repo
            .snapshot()
            .tasks.find((t) => t.title === 'Smoke undated with goal')
            .checklist.map(({ id, done }) => [id, done]),
        ),
        [
          ['two', true],
          ['three', false],
          ['one', true],
        ],
      );
      const inboxBlockerMeter = inbox.locator('.tp-blocker-progress');
      assert.equal(await inboxBlockerMeter.getAttribute('aria-valuemax'), '2');
      assert.equal(await inboxBlockerMeter.getAttribute('aria-valuenow'), '1');
      assert.match(
        await inboxBlockerMeter.evaluate((n) => getComputedStyle(n).backgroundImage),
        /50%/,
      );
      assert.equal(await inbox.locator('.tp-plan-task').textContent(), '');
      await inbox.locator('.tp-plan-task').click();
      const deadline = dialog.locator('.tp-move-options .tp-date');
      await dialog.locator('.tp-move-options > summary').click();
      const format = await deadline.getAttribute('data-date-format');
      const dateText = (d) =>
        format === 'iso' ? '2026-10-' + d : format === 'mdy' ? '10/' + d + '/2026' : d + '.10.2026';
      await deadline.fill(dateText('01'));
      await dialog.locator('button[type=submit]').click();
      await dialog.locator('[role=alert]').waitFor();
      assert.equal(
        await page.evaluate(
          () =>
            window.tp.plugin.repo
              .snapshot()
              .tasks.find((t) => t.title === 'Smoke undated with goal').scheduled,
        ),
        '',
      );
      await deadline.fill(dateText('04'));
      if (width === 390) await dialog.locator('.tp-move-form > .tp-field .tp-date').press('Enter');
      else
        await dialog
          .getByRole('button', { name: language === 'ru' ? 'Сегодня' : 'Today', exact: true })
          .click();
      await inbox.waitFor({ state: 'detached' });
      assert.equal(
        await page.evaluate(
          () =>
            window.tp.plugin.repo
              .snapshot()
              .tasks.find((t) => t.title === 'Smoke undated with goal').due,
        ),
        '2026-10-04',
      );

      await nav('today').click();
      await page.locator('[data-today-mode=board]').click();
      const card = main.locator('.tp-board-card').filter({ hasText: 'Smoke undated with goal' });
      await checkProgress(card, 2);
      assert.equal(await card.locator('.tp-blocker-progress').getAttribute('aria-valuenow'), '1');
      assert.equal(await main.locator('.tp-board-column').count(), 3);
      assert.equal(
        await main.locator('.tp-board-card').filter({ hasText: 'Smoke stays undated' }).count(),
        0,
      );
      assert.equal(
        await main.locator('.tp-board-card').filter({ hasText: 'Smoke overdue' }).count(),
        0,
      );
      assert.match(await main.locator('.tp-today-overdue > summary').textContent(), /[1-9]/);
      assert.equal(await card.getAttribute('data-status'), 'todo');
      await card.locator('summary').press('Enter');
      await card
        .getByRole('button', { name: language === 'ru' ? 'В работе' : 'In progress', exact: true })
        .click();
      await page.waitForFunction(() =>
        [...document.querySelectorAll('.tp-board-card[data-status="in-progress"]')].some((n) =>
          n.textContent.includes('Smoke undated with goal'),
        ),
      );
      if (width === 1440) {
        await card
          .locator('.tp-board-title')
          .dragTo(main.locator('.tp-board-column[data-status=done] h2'));
        await page.waitForFunction(() =>
          [...document.querySelectorAll('.tp-board-card[data-status=done]')].some((n) =>
            n.textContent.includes('Smoke undated with goal'),
          ),
        );
      }
      await page.locator('[data-today-mode=list]').click();
      assert.equal(
        await main.locator('.tp-task-title').filter({ hasText: 'Smoke undated with goal' }).count(),
        1,
      );
      assert.equal(await noOverflow(), true);
      await page.locator('.tp-filters-toggle').click();
      const search = page.locator('.tp-filter-panel input[type=search]');
      await search.fill('Smoke undated');
      assert.equal(await main.locator('.tp-task-title').count(), 1);

      await nav('calendar').click();
      await page.locator('[data-calendar-view=agenda]').click();
      assert.equal(
        await main
          .locator('.tp-calendar-agenda .tp-task-title')
          .filter({ hasText: 'Smoke undated with goal' })
          .count(),
        2,
      );
      assert.equal(await noOverflow(), true);
      for (const mode of ['day', 'week', 'two-weeks', 'month']) {
        await page.locator('[data-calendar-view=' + mode + ']').click();
        assert.equal(await main.locator('.tp-calendar-grid').count(), 1);
        assert.equal(await noOverflow(), true);
      }
      await nav('projects').click();
      const goal = main.locator('.tp-project-summary').filter({ hasText: 'Household' });
      const goalGroup = goal.locator('../..');
      const summaries = await goalGroup.locator('.tp-project-summary').evaluateAll((rows) =>
        rows.map((row) => ({
          title: row.querySelector('strong').textContent,
          status: row.querySelector('.tp-goal-status').dataset.status,
        })),
      );
      assert.ok(
        summaries.findIndex((row) => row.title === 'ZZZ active goal') <
          summaries.findIndex((row) => row.title === 'AAA deferred goal'),
      );
      for (const [title, label] of [
        ['ZZZ active goal', language === 'ru' ? 'В работе' : 'In progress'],
        ['AAA deferred goal', language === 'ru' ? 'Отложено' : 'Backlog'],
      ]) {
        const badge = goalGroup
          .locator('.tp-project-summary')
          .filter({ hasText: title })
          .getByRole('img', { name: label, exact: true });
        assert.equal(await badge.getAttribute('data-mock-tooltip'), label);
        assert.equal(await badge.getAttribute('title'), null);
        assert.equal(await badge.textContent(), '');
        assert.equal(await badge.locator('svg').count(), 1);
      }
      await goal.click();
      await main.locator('.tp-task-title').filter({ hasText: 'Smoke stays undated' }).waitFor();
      await goal.locator('.tp-goal-progress').waitFor();
      const goalCard = goal.locator('..');
      assert.equal(
        Number(await goal.locator('.tp-goal-progress').getAttribute('aria-valuemax')),
        await goalCard.locator('.tp-project-content .tp-task').count(),
      );
      await goal.locator('..').locator('.tp-project-tools button.tp-icon-button').first().click();
      assert.equal(await dialog.locator('.tp-goal-outcome').evaluate((n) => n.open), false);
      await dialog.locator('.tp-goal-outcome > summary').click();
      await dialog.locator('textarea.tp-result').waitFor();
      assert.equal(await dialog.evaluate((n) => n.scrollWidth <= n.clientWidth + 1), true);
      await dialog.getByRole('button', { name: language === 'ru' ? 'Отмена' : 'Cancel' }).click();
      assert.equal(
        await main.locator('.tp-task-title').filter({ hasText: 'Smoke stays undated' }).count(),
        1,
      );

      await nav('statistics').click();
      assert.equal(await main.locator('.tp-activity-total').count(), 3);
      assert.equal(await main.locator('.tp-activity-chart').count(), 1);
      await main.locator('[data-work-chart=time]').click();
      assert.equal(await main.locator('.tp-activity-chart').count(), 0);
      assert.equal(await main.locator('.tp-time-chart').count(), 1);
      await main.locator('[data-stats-mode=finance]').click();
      await main.locator('.tp-finance-chart').first().waitFor();
      assert.equal(await main.locator('.tp-expense-history').count(), 0);
      await nav('payments').click();
      assert.match(await main.locator('.tp-expense-history').textContent(), /Smoke paid expense/);
      await main.locator('[data-expense-mode=subscriptions]').click();
      assert.equal(await main.locator('.tp-subscription-summary').count(), 1);
      const subscription = main.locator('.tp-subscription').first();
      const subscriptionMenu = subscription.locator('.tp-subscription-menu');
      const menuTrigger = subscriptionMenu.locator('summary');
      assert.equal(await subscriptionMenu.locator('.tp-subscription-actions').isVisible(), false);
      const closed = await subscription.boundingBox();
      await menuTrigger.click();
      assert.equal(await subscriptionMenu.locator('.tp-subscription-actions button').count(), 5);
      assert.equal(await subscriptionMenu.locator('.tp-subscription-actions').isVisible(), true);
      assert.equal((await subscription.boundingBox()).height, closed.height);
      await menuTrigger.press('Escape');
      assert.equal(await subscriptionMenu.locator('.tp-subscription-actions').isVisible(), false);

      assert.equal(await main.locator('.tp-finance-chart').count(), 0);
      assert.equal(await noOverflow(), true);
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log(
      'PASS Inbox → Today, board keyboard/drag, filter isolation, five calendar modes, goals and finance across three panel widths',
    );
  } finally {
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

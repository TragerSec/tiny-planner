# Tiny Planner

**1.1.0 · Obsidian 1.7.2+ · Desktop and mobile**

Plan tasks, goals and expenses in Obsidian. The planner stores its records as Markdown notes in your vault and works offline.

## Install

In Obsidian, open **Settings → Community plugins → Browse** and search for [Tiny Planner](https://community.obsidian.md/plugins/tiny-planner).

For manual installation, download `main.js`, `manifest.json` and `styles.css` from the same [GitHub release](https://github.com/TragerSec/tiny-planner/releases). Copy them into `<vault>/.obsidian/plugins/tiny-planner/`, using your vault’s configuration folder if it differs. Reload Obsidian and enable Tiny Planner. During an update, replace all three files together and keep your notes and `data.json`.

## Start here

1. Run **Tiny Planner: Open planner** from the command palette or use the calendar-check ribbon icon.
2. Select **Add task**, enter a title and save. You can add subtasks and blockers directly in the form.
3. Use **Schedule** in Inbox to choose a work date and an optional deadline. Open Today to work from a list or board.

| Section | Purpose |
| --- | --- |
| Inbox | Capture and schedule tasks without dates, including tasks assigned to a goal. |
| Today | Review scheduled and overdue work as a list or board. |
| Calendar | Plan work dates and deadlines in Day, Week, Two weeks, Month or Agenda. |
| Goals | Group tasks by area and goal, track progress and record outcomes. |
| Payments | Record expenses and manage subscriptions. |
| Statistics | Review completed work, time spent and finances by calendar period. |

The calendar keeps work dates and deadlines separate. Drag a work or deadline card to move that date. Use the display options to show task details or payments. The optional Month overview shows three entries per date. Choose **Show more** in that overview to open the full day.

Settings include Russian and English, date format, currency for new expenses and keyboard shortcuts. Historical expenses retain their original currencies. For more, see the [user guide](GUIDE.md).

## Your data

New notes default to `Planner/Areas`, `Planner/Goals` and `Planner/Tasks`. Existing notes in `Planner/Projects` keep their links. Tiny Planner preserves note bodies and unknown properties, uses Obsidian’s configured trash and sends no telemetry.

Use **Export vault to ZIP** in plugin settings to save notes and attachments with their folder structure. The export excludes Obsidian’s configuration directory. See the [data schema](docs/SCHEMA.md) and [security policy](SECURITY.md).

## Development

Use Node.js 22 and the committed lockfiles.

```sh
npm ci --ignore-scripts
npm ci --prefix tools/obsidian-lint --ignore-scripts
npm run check
npm run verify:build
npx --no-install playwright install --with-deps chromium
npm run test:browser
```

`npm run check` validates release metadata, runs the Obsidian linter, checks types, builds the plugin and runs the tests. `npm run verify:build` compares the generated bundle against a fresh build. The browser suite tests the built plugin with an Obsidian API adapter.

[Development](docs/DEVELOPMENT.md) · [Installation and publishing](INSTALL.md) · [Release notes](RELEASE_NOTES.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)

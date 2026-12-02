# Install Tiny Planner

The manifest targets Obsidian 1.7.2 or newer. Node.js is not required to use the plugin.

## Manual installation or update

1. Download `main.js`, `manifest.json` and `styles.css` from the same release, or extract the install ZIP for that release.
2. Create `<vault>/.obsidian/plugins/tiny-planner/`. If your configuration directory has another name, use it instead of `.obsidian`.
3. Copy `main.js`, `manifest.json` and `styles.css` directly into that folder. For an update, replace the existing three files together.
4. Reload Obsidian and enable Tiny Planner in **Settings → Community plugins**.
5. Open the planner through the calendar-check ribbon icon or **Tiny Planner: Open planner** in the command palette.

Your planner notes remain in the vault during an update. The runtime files must come from the same build.

## Community installation

After listing approval, search for Tiny Planner in **Settings → Community plugins → Browse**, install it and enable it. A GitHub release alone does not imply Community approval.

## First steps

Create an area and a project, then add a task in Today or Inbox. Click a title to edit its details. Choose your interface language and date format in settings. Read the built-in Guide or [GUIDE.md](GUIDE.md) for behavior and controls.

## Publishing version 1.1.0

Merge the source, metadata, tests and workflows into the repository's default
branch. Wait for the Checks workflow and run the Obsidian submission preview
scan on that commit. Then push a tag named exactly `1.1.0` on the checked commit.

The Release workflow runs the same checks, rebuilds and compares the SHA-256
checksums of the three release assets. It publishes `main.js`, `manifest.json`
and `styles.css` with the description from `RELEASE_NOTES.md`. Reruns verify
existing published assets and finish draft releases.

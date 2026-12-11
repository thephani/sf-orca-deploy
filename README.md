# Salesforce Deploy for Orca

Deploy Salesforce DX metadata and manage target orgs per Orca worktree — without leaving Orca for VS Code.

## Features

- **Single-Row Target Org Picker & Status Bar:** Displays the active worktree's Salesforce org (`SF: TDEV`) in Orca's status bar and lets you switch authenticated `sf` orgs in one click with environment badges (`Sandbox`, `Scratch`, `Prod`).
- **Auto-Inherit `.sf/config.json` on New Worktrees:** Automatically copies the parent Git repository's `target-org` whenever Orca creates a new Salesforce worktree (configurable in plugin settings).
- **Changed, Branch & Custom Tabs:** Deploy uncommitted working-tree edits (`Changed`), committed branch diffs ahead of your base branch (`Branch`), or any custom metadata path with configurable Apex test levels (`Custom`).
- **Checkbox Selection, Metadata Icons & File Menu:** Collapses paired Apex `-meta.xml` files and LWC/Aura bundles into clean single-line rows with full paths on hover and a `...` menu (`Deploy file`, `Dry run file`, `Open in editor`, `Copy path`).
- **Dynamic Status Banner & Collapsible Log:** Live `MM:SS` elapsed timer, progress bar, cancel button, non-sandbox production safety guard, and a collapsible deployment log with one-click copy and auto-expand on failure (click component errors to open the file in Orca).
- **Native Light & Dark Themes:** Soft Lavender pastel light theme and harmonious lavender-slate dark mode synchronized with Orca's appearance.

## Prerequisites

- [Salesforce CLI (`sf`)](https://developer.salesforce.com/tools/salesforcecli) installed and up to date (`sf update`) with at least one authenticated org (`sf org login web`).
- A local Salesforce DX repository containing `sfdx-project.json`.

## Install in Orca

```sh
orca plugin install thephani/sf-orca-deploy
```

Or install from **Settings → Plugins** in Orca.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `autoInheritOrg` | `true` | Copy `.sf/config.json` from the parent Git repository when Orca creates a new Salesforce worktree. |
| `requireProdConfirm` | `true` | Require explicit confirmation before running a real deploy to a non-sandbox, non-scratch org. |
| `sfExecutable` | `sf` | Command or absolute path to the Salesforce CLI executable. |

## Development

```sh
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin dev load . --json
```

## License

MIT — see [LICENSE](./LICENSE).

// The panel <-> worker contract, declared once so src/panel.tsx and src/worker.ts stay in sync.
import type { TestLevel, WorkspaceState } from './types'

export type { WorkspaceState }

export interface DeployStartInput {
  paths: string[]
  dryRun: boolean
  targetOrg?: string
  testLevel?: TestLevel
  tests?: string[]
  confirmProd?: boolean
}

export interface DeployStartOutput {
  started: boolean
  jobId?: string
  needsProdConfirm?: boolean
  targetOrg?: string
  error?: string
}

declare module 'orca' {
  interface PluginRequests {
    /** Load or refresh the focused workspace state (org, changed metadata files, deploy status). */
    'sf.workspace.state': {
      input?: { refreshOrgs?: boolean }
      output: WorkspaceState
    }
    /** Refresh the cached `sf org list --all --json` results. */
    'sf.orgs.refresh': {
      output: WorkspaceState
    }
    /** Set the focused worktree's Salesforce target org in `.sf/config.json`. */
    'sf.org.set': {
      input: { targetOrg: string }
      output: WorkspaceState
    }
    /** Copy the target org from the parent git repository's `.sf/config.json`. */
    'sf.org.inherit': {
      output: WorkspaceState
    }
    /** Start an asynchronous `sf project deploy start` job in the worker. */
    'sf.deploy.start': {
      input: DeployStartInput
      output: DeployStartOutput
    }
    /** Cancel the currently running deploy process, if any. */
    'sf.deploy.cancel': {
      output: { cancelled: boolean }
    }
    /** Open a metadata file in Orca's editor tab. */
    'sf.file.open': {
      input: { path: string }
      output: { opened: boolean }
    }
  }

  interface PluginPanelEvents {
    /** Pushed whenever the focused workspace, target org, or deploy job state changes. */
    'sf.state.changed': WorkspaceState
  }
}

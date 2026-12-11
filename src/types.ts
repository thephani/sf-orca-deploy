// Pure JSON data shapes shared across src/sf.ts, src/worker.ts, and src/panel.tsx.
// Keep this file free of Orca runtime imports so src/sf.ts stays portable to any CLI or agent.

export type OrgCategory = 'sandbox' | 'scratch' | 'devhub' | 'org'

export interface SfOrg {
  /** Preferred identifier used with `--target-org`: alias if present, otherwise username. */
  target: string
  alias: string | null
  username: string
  orgId: string | null
  instanceUrl: string | null
  category: OrgCategory
  isSandbox: boolean
  isScratch: boolean
  isDevHub: boolean
  /** True when the org is neither a sandbox nor a scratch org. */
  isProductionLike: boolean
  connectedStatus: string | null
}

export type FileChangeStatus = 'modified' | 'added' | 'untracked' | 'renamed' | 'committed'

export interface MetadataChange {
  /** Workspace-relative path to the changed file (POSIX separators). */
  path: string
  /** Path passed to `sf project deploy start --source-dir` (e.g., LWC bundle folder or metadata file). */
  deployPath: string
  /** Short display name (e.g., `MyController.cls` or `lwc/myWidget`). */
  label: string
  /** Salesforce metadata folder hint (e.g., `classes`, `lwc`, `objects`, `flows`). */
  kind: string
  status: FileChangeStatus
}

export type TestLevel = 'NoTestRun' | 'RunLocalTests' | 'RunAllTestsInOrg' | 'RunSpecifiedTests'

export interface DeployComponentIssue {
  fullName: string
  fileName: string | null
  /** Best-effort workspace-relative file path so clicking the error opens it in Orca. */
  workspacePath: string | null
  componentType: string | null
  problem: string
  lineNumber: number | null
  columnNumber: number | null
}

export interface DeployTestFailure {
  className: string
  methodName: string
  message: string
}

export interface DeployResult {
  jobId: string
  workspaceId: string | null
  targetOrg: string
  dryRun: boolean
  paths: string[]
  status: 'succeeded' | 'failed' | 'cancelled'
  deployId: string | null
  deployUrl: string | null
  deployedCount: number
  totalCount: number
  errorCount: number
  testErrorCount: number
  summary: string
  failures: DeployComponentIssue[]
  testFailures: DeployTestFailure[]
  rawError: string | null
  /** Human-readable log lines shown in the collapsible Deployment log and copied to clipboard. */
  logLines: string[]
  startedAt: number
  finishedAt: number
}

export interface DeployProgress {
  deployed: number
  total: number
}

export interface DeployJob {
  jobId: string
  workspaceId: string | null
  targetOrg: string
  dryRun: boolean
  paths: string[]
  testLevel?: TestLevel
  progress: DeployProgress | null
  startedAt: number
}

export interface WorkspaceInfo {
  id: string
  name: string
  path: string
  branch: string | null
  kind: 'worktree' | 'folder'
}

export interface PluginSettingsSnapshot {
  autoInheritOrg: boolean
  requireProdConfirm: boolean
  sfExecutable: string
}

export interface WorkspaceState {
  workspace: WorkspaceInfo | null
  isSfdxProject: boolean
  packageDirs: string[]
  targetOrg: string | null
  mainRepoTargetOrg: string | null
  orgs: SfOrg[]
  orgsLoadedAt: number | null
  orgsError: string | null
  workingFiles: MetadataChange[]
  branchFiles: MetadataChange[]
  branchBaseRef: string | null
  activeJob: DeployJob | null
  lastResult: DeployResult | null
  settings: PluginSettingsSnapshot
}

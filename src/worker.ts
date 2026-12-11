// Orca worker for Salesforce Deploy: resolves the focused worktree, updates the status bar,
// auto-inherits .sf/config.json on new worktrees, and runs `sf` CLI deploys asynchronously.
import type { OrcaWorkerApi } from 'orca/worker'
import './protocol'
import {
  defaultCommandRunner,
  findMainRepoPath,
  findSfdxProject,
  inheritTargetOrgFromMainRepo,
  listBranchMetadataChanges,
  listOrgs,
  listWorkingMetadataChanges,
  readTargetOrgFromConfig,
  reconcileOrgAliases,
  runDeploy,
  writeTargetOrgToConfig,
  type CommandRunner
} from './sf'
import type {
  DeployJob,
  DeployResult,
  PluginSettingsSnapshot,
  SfOrg,
  WorkspaceInfo,
  WorkspaceState
} from './types'

const STORAGE_ORGS_CACHE = 'orgsCache'
const STORAGE_LAST_RESULTS = 'lastResults'
const ORG_CACHE_TTL_MS = 15 * 60 * 1000

interface OrgsCache {
  orgs: SfOrg[]
  loadedAt: number
}

let activeRunner: CommandRunner = defaultCommandRunner

/** Test seam: lets unit tests inject a deterministic command runner. */
export function setCommandRunnerForTests(runner: CommandRunner): void {
  activeRunner = runner
}

let activeAbortController: AbortController | null = null
let activeJob: DeployJob | null = null

async function readSettings(orca: OrcaWorkerApi): Promise<PluginSettingsSnapshot> {
  try {
    const all = await orca.settings.get()
    return {
      autoInheritOrg: typeof all.autoInheritOrg === 'boolean' ? all.autoInheritOrg : true,
      requireProdConfirm:
        typeof all.requireProdConfirm === 'boolean' ? all.requireProdConfirm : true,
      sfExecutable:
        typeof all.sfExecutable === 'string' && all.sfExecutable.trim()
          ? all.sfExecutable.trim()
          : 'sf'
    }
  } catch {
    return { autoInheritOrg: true, requireProdConfirm: true, sfExecutable: 'sf' }
  }
}

async function readOrgsCache(orca: OrcaWorkerApi): Promise<OrgsCache | null> {
  try {
    const raw = await orca.storage.get(STORAGE_ORGS_CACHE)
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      Array.isArray((raw as Record<string, unknown>).orgs) &&
      typeof (raw as Record<string, unknown>).loadedAt === 'number'
    ) {
      return raw as unknown as OrgsCache
    }
  } catch {
    // Ignore storage read issues.
  }
  return null
}

async function writeOrgsCache(orca: OrcaWorkerApi, cache: OrgsCache): Promise<void> {
  try {
    await orca.storage.set(STORAGE_ORGS_CACHE, cache as unknown as Record<string, never>)
  } catch {
    // Non-fatal.
  }
}

async function readLastResult(
  orca: OrcaWorkerApi,
  workspaceId: string | null
): Promise<DeployResult | null> {
  if (!workspaceId) return null
  try {
    const raw = await orca.storage.get(STORAGE_LAST_RESULTS)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const entry = (raw as Record<string, unknown>)[workspaceId]
      if (entry && typeof entry === 'object') {
        return entry as unknown as DeployResult
      }
    }
  } catch {
    // Ignore storage read issues.
  }
  return null
}

async function saveLastResult(orca: OrcaWorkerApi, result: DeployResult): Promise<void> {
  if (!result.workspaceId) return
  try {
    const raw = await orca.storage.get(STORAGE_LAST_RESULTS)
    const map: Record<string, unknown> =
      raw && typeof raw === 'object' && !Array.isArray(raw)
        ? { ...(raw as Record<string, unknown>) }
        : {}
    map[result.workspaceId] = result
    // Cap history map to 25 workspaces to keep storage lean.
    const keys = Object.keys(map)
    if (keys.length > 25) {
      delete map[keys[0]]
    }
    await orca.storage.set(STORAGE_LAST_RESULTS, map as unknown as Record<string, never>)
  } catch {
    // Non-fatal.
  }
}

async function resolveFocusedWorkspace(orca: OrcaWorkerApi): Promise<WorkspaceInfo | null> {
  try {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx) return null
    const list = await orca.host.call('workspace.list')
    const workspaces = list.workspaces ?? []
    const match =
      (ctx.workspaceId ? workspaces.find((w) => w.id === ctx.workspaceId) : undefined) ??
      workspaces.find(
        (w) =>
          w.name === ctx.displayName && (ctx.branch ? w.branch === ctx.branch : true)
      )
    if (!match || !match.path) return null
    // Only operate on local workspaces (remote SSH/runtime hosts are not readable locally).
    if (match.hostId && match.hostId !== 'local') return null
    return {
      id: match.id,
      name: match.name,
      path: match.path,
      branch: match.branch,
      kind: match.kind
    }
  } catch {
    return null
  }
}

function findOrgMeta(orgs: SfOrg[], targetOrg: string | null): SfOrg | null {
  if (!targetOrg) return null
  return orgs.find((o) => o.target === targetOrg || o.username === targetOrg || o.alias === targetOrg) ?? null
}

async function updateStatusBar(orca: OrcaWorkerApi, state: WorkspaceState): Promise<void> {
  if (!orca.host.has('statusBar.update')) return
  try {
    if (!state.workspace || !state.isSfdxProject) {
      await orca.host.call('statusBar.update', { id: 'sf-org', visible: false })
      return
    }
    if (state.activeJob && state.activeJob.workspaceId === state.workspace.id) {
      const mode = state.activeJob.dryRun ? 'Dry-Run' : 'Deploying'
      await orca.host.call('statusBar.update', {
        id: 'sf-org',
        visible: true,
        text: `SF: ${mode} (${state.activeJob.targetOrg})`,
        tone: 'accent',
        tooltip: `${mode} ${state.activeJob.paths.length} source path(s) to ${state.activeJob.targetOrg}`
      })
      return
    }
    if (!state.targetOrg) {
      await orca.host.call('statusBar.update', {
        id: 'sf-org',
        visible: true,
        text: 'SF: No Org',
        tone: 'warning',
        tooltip: state.mainRepoTargetOrg
          ? `No target org set for this worktree (main repo uses ${state.mainRepoTargetOrg}). Open Salesforce Deploy panel to set one.`
          : 'No Salesforce target org set for this worktree. Open Salesforce Deploy panel to pick one.'
      })
      return
    }
    const orgMeta = findOrgMeta(state.orgs, state.targetOrg)
    const isProd = orgMeta?.isProductionLike ?? false
    await orca.host.call('statusBar.update', {
      id: 'sf-org',
      visible: true,
      text: isProd ? `SF: ${state.targetOrg} (Prod)` : `SF: ${state.targetOrg}`,
      tone: isProd ? 'danger' : 'accent',
      tooltip: orgMeta
        ? `Target org: ${orgMeta.target} (${orgMeta.username})${orgMeta.instanceUrl ? ` — ${orgMeta.instanceUrl}` : ''}`
        : `Target org: ${state.targetOrg}`
    })
  } catch {
    // Status bar updates are desktop-only; ignore errors in headless/test hosts.
  }
}

async function loadOrgs(
  orca: OrcaWorkerApi,
  cwd: string,
  sfExecutable: string,
  forceRefresh: boolean
): Promise<{ orgs: SfOrg[]; loadedAt: number | null; error: string | null }> {
  const cached = await readOrgsCache(orca)
  if (!forceRefresh && cached && Date.now() - cached.loadedAt < ORG_CACHE_TTL_MS) {
    return { orgs: reconcileOrgAliases(cached.orgs), loadedAt: cached.loadedAt, error: null }
  }
  const fresh = await listOrgs(cwd, sfExecutable, activeRunner)
  if (fresh.error) {
    return {
      orgs: reconcileOrgAliases(cached?.orgs ?? []),
      loadedAt: cached?.loadedAt ?? null,
      error: fresh.error
    }
  }
  const reconciled = reconcileOrgAliases(fresh.orgs)
  const loadedAt = Date.now()
  await writeOrgsCache(orca, { orgs: reconciled, loadedAt })
  return { orgs: reconciled, loadedAt, error: null }
}

async function computeWorkspaceState(
  orca: OrcaWorkerApi,
  options: { refreshOrgs?: boolean } = {}
): Promise<WorkspaceState> {
  const settings = await readSettings(orca)
  const workspace = await resolveFocusedWorkspace(orca)
  if (!workspace) {
    const emptyState: WorkspaceState = {
      workspace: null,
      isSfdxProject: false,
      packageDirs: [],
      targetOrg: null,
      mainRepoTargetOrg: null,
      orgs: [],
      orgsLoadedAt: null,
      orgsError: null,
      workingFiles: [],
      branchFiles: [],
      branchBaseRef: null,
      activeJob,
      lastResult: null,
      settings
    }
    await updateStatusBar(orca, emptyState)
    return emptyState
  }

  const project = findSfdxProject(workspace.path)
  if (!project.isSfdx) {
    const nonSfState: WorkspaceState = {
      workspace,
      isSfdxProject: false,
      packageDirs: [],
      targetOrg: null,
      mainRepoTargetOrg: null,
      orgs: [],
      orgsLoadedAt: null,
      orgsError: null,
      workingFiles: [],
      branchFiles: [],
      branchBaseRef: null,
      activeJob: activeJob?.workspaceId === workspace.id ? activeJob : null,
      lastResult: null,
      settings
    }
    await updateStatusBar(orca, nonSfState)
    return nonSfState
  }

  const targetOrg = readTargetOrgFromConfig(workspace.path)
  const [mainRepoPath, workingFiles, branchDiff, orgsResult, lastResult] = await Promise.all([
    findMainRepoPath(workspace.path, activeRunner),
    listWorkingMetadataChanges(workspace.path, project.packageDirs, activeRunner),
    listBranchMetadataChanges(workspace.path, project.packageDirs, activeRunner),
    loadOrgs(orca, workspace.path, settings.sfExecutable, Boolean(options.refreshOrgs)),
    readLastResult(orca, workspace.id)
  ])
  const mainRepoTargetOrg = mainRepoPath ? readTargetOrgFromConfig(mainRepoPath) : null

  const state: WorkspaceState = {
    workspace,
    isSfdxProject: true,
    packageDirs: project.packageDirs,
    targetOrg,
    mainRepoTargetOrg,
    orgs: orgsResult.orgs,
    orgsLoadedAt: orgsResult.loadedAt,
    orgsError: orgsResult.error,
    workingFiles,
    branchFiles: branchDiff.files,
    branchBaseRef: branchDiff.baseRef,
    activeJob: activeJob?.workspaceId === workspace.id ? activeJob : null,
    lastResult,
    settings
  }
  await updateStatusBar(orca, state)
  return state
}

async function broadcastState(
  orca: OrcaWorkerApi,
  options: { refreshOrgs?: boolean } = {}
): Promise<WorkspaceState> {
  const state = await computeWorkspaceState(orca, options)
  orca.panels.post('sf.state.changed', state)
  return state
}

export default function activate(orca: OrcaWorkerApi): void {
  const startDeploy = async (input: {
    paths: string[]
    dryRun: boolean
    targetOrg?: string
    testLevel?: 'NoTestRun' | 'RunLocalTests' | 'RunAllTestsInOrg' | 'RunSpecifiedTests'
    tests?: string[]
    confirmProd?: boolean
  }) => {
    if (activeJob) {
      return { started: false, error: 'A Salesforce deploy is already running.' }
    }
    const state = await computeWorkspaceState(orca)
    if (!state.workspace || !state.isSfdxProject) {
      return { started: false, error: 'Focused workspace is not a Salesforce DX project.' }
    }
    const targetOrg = (input.targetOrg ?? state.targetOrg ?? '').trim()
    if (!targetOrg) {
      return { started: false, error: 'Select a target Salesforce org first.' }
    }
    const paths = Array.from(new Set(input.paths.map((p) => p.trim()).filter(Boolean)))
    if (paths.length === 0) {
      return { started: false, error: 'No Salesforce source paths selected to deploy.' }
    }

    const orgMeta = findOrgMeta(state.orgs, targetOrg)
    const isProdLike = orgMeta ? orgMeta.isProductionLike : false
    if (!input.dryRun && state.settings.requireProdConfirm && isProdLike && !input.confirmProd) {
      return {
        started: false,
        needsProdConfirm: true,
        targetOrg,
        error: `${targetOrg} is not a sandbox or scratch org. Confirm before deploying.`
      }
    }

    const jobId = `sf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    const workspace = state.workspace
    const sfExecutable = state.settings.sfExecutable
    const controller = new AbortController()
    activeAbortController = controller
    activeJob = {
      jobId,
      workspaceId: workspace.id,
      targetOrg,
      dryRun: input.dryRun,
      paths,
      ...(input.testLevel ? { testLevel: input.testLevel } : {}),
      progress: null,
      startedAt: Date.now()
    }

    void broadcastState(orca)

    // Execute the deploy asynchronously so long-running deployments never hit plugin.request timeout.
    void runDeploy(
      {
        jobId,
        workspaceId: workspace.id,
        workspacePath: workspace.path,
        targetOrg,
        paths,
        dryRun: input.dryRun,
        testLevel: input.testLevel,
        tests: input.tests,
        sfExecutable,
        signal: controller.signal
      },
      activeRunner
    )
      .then(async (result) => {
        activeJob = null
        activeAbortController = null
        await saveLastResult(orca, result)
        await broadcastState(orca)
        try {
          await orca.host.call('notifications.show', {
            title:
              result.status === 'succeeded'
                ? `Salesforce ${result.dryRun ? 'Dry-Run' : 'Deploy'} Succeeded`
                : result.status === 'cancelled'
                  ? `Salesforce ${result.dryRun ? 'Dry-Run' : 'Deploy'} Cancelled`
                  : `Salesforce ${result.dryRun ? 'Dry-Run' : 'Deploy'} Failed`,
            body: result.summary
          })
        } catch {
          // Notifications are optional.
        }
      })
      .catch(async (err) => {
        activeJob = null
        activeAbortController = null
        orca.log(`Unexpected deploy error: ${err instanceof Error ? err.message : String(err)}`)
        await broadcastState(orca)
      })

    return { started: true, jobId, targetOrg }
  }

  // Panel RPC handlers
  orca.panels.handle('sf.workspace.state', async (input) => {
    return computeWorkspaceState(orca, { refreshOrgs: Boolean(input?.refreshOrgs) })
  })

  orca.panels.handle('sf.orgs.refresh', async () => {
    return broadcastState(orca, { refreshOrgs: true })
  })

  orca.panels.handle('sf.org.set', async ({ targetOrg }) => {
    const workspace = await resolveFocusedWorkspace(orca)
    if (!workspace) return computeWorkspaceState(orca)
    const trimmed = targetOrg.trim()
    if (trimmed) {
      writeTargetOrgToConfig(workspace.path, trimmed)
    }
    return broadcastState(orca)
  })

  orca.panels.handle('sf.org.inherit', async () => {
    const workspace = await resolveFocusedWorkspace(orca)
    if (!workspace) return computeWorkspaceState(orca)
    await inheritTargetOrgFromMainRepo(workspace.path, activeRunner)
    return broadcastState(orca)
  })

  orca.panels.handle('sf.deploy.start', async (input) => startDeploy(input))

  orca.panels.handle('sf.deploy.cancel', async () => {
    if (!activeAbortController) return { cancelled: false }
    activeAbortController.abort()
    return { cancelled: true }
  })

  orca.panels.handle('sf.file.open', async ({ path: filePath }) => {
    const workspace = await resolveFocusedWorkspace(orca)
    if (!workspace || !filePath.trim()) return { opened: false }
    try {
      await orca.host.call('editor.open', { workspaceId: workspace.id, path: filePath })
      return { opened: true }
    } catch {
      return { opened: false }
    }
  })

  // Command palette actions
  orca.commands.register('sf-deploy.refresh', async () => {
    const state = await broadcastState(orca, { refreshOrgs: true })
    if (!state.isSfdxProject) return 'Focused workspace is not a Salesforce DX project.'
    return `Salesforce Deploy refreshed (${state.targetOrg ?? 'No org set'}, ${state.workingFiles.length} changed file(s)).`
  })

  orca.commands.register('sf-deploy.deployChanged', async () => {
    const state = await computeWorkspaceState(orca)
    const paths = state.workingFiles.map((f) => f.deployPath)
    const res = await startDeploy({ paths, dryRun: false })
    return res.started
      ? `Started deploy of ${paths.length} path(s) to ${res.targetOrg}.`
      : (res.error ?? 'Deploy not started.')
  })

  orca.commands.register('sf-deploy.dryRunChanged', async () => {
    const state = await computeWorkspaceState(orca)
    const paths = state.workingFiles.map((f) => f.deployPath)
    const res = await startDeploy({ paths, dryRun: true })
    return res.started
      ? `Started dry-run of ${paths.length} path(s) to ${res.targetOrg}.`
      : (res.error ?? 'Dry-run not started.')
  })

  // Workspace lifecycle events
  orca.events.on('workspace.changed', async () => {
    await broadcastState(orca)
  })

  orca.events.on('workspace.created', async (event) => {
    const settings = await readSettings(orca)
    if (!settings.autoInheritOrg || !event.path) return
    const project = findSfdxProject(event.path)
    if (!project.isSfdx) return
    const result = await inheritTargetOrgFromMainRepo(event.path, activeRunner)
    if (result.inherited && result.targetOrg) {
      orca.log(`Inherited Salesforce target-org "${result.targetOrg}" for worktree ${event.branch}`)
      try {
        await orca.host.call('notifications.show', {
          title: 'Salesforce Org Inherited',
          body: `Set target org "${result.targetOrg}" on new worktree ${event.branch}.`
        })
      } catch {
        // Non-fatal.
      }
    }
  })

  // Sync status bar immediately when the worker starts.
  void computeWorkspaceState(orca)
}

export function deactivate(): void {
  if (activeAbortController) {
    activeAbortController.abort()
    activeAbortController = null
  }
  activeJob = null
}

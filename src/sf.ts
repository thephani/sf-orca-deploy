// Pure Salesforce CLI + Git helpers (no Orca imports).
// Designed so this module can also back a standalone CLI or MCP server later.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {
  DeployComponentIssue,
  DeployResult,
  DeployTestFailure,
  FileChangeStatus,
  MetadataChange,
  OrgCategory,
  SfOrg,
  TestLevel
} from './types'

export interface CommandOptions {
  cwd: string
  signal?: AbortSignal
  timeoutMs?: number
}

export interface CommandOutput {
  stdout: string
  stderr: string
  exitCode: number | null
  cancelled: boolean
}

export type CommandRunner = (
  command: string,
  args: string[],
  options: CommandOptions
) => Promise<CommandOutput>

const EXTRA_PATHS = ['/usr/local/bin', '/opt/homebrew/bin', '/usr/bin', '/bin']

function buildEnv(): NodeJS.ProcessEnv {
  const currentPath = process.env.PATH ?? ''
  const parts = currentPath.split(path.delimiter).filter(Boolean)
  for (const dir of EXTRA_PATHS) {
    if (!parts.includes(dir)) parts.push(dir)
  }
  return {
    ...process.env,
    PATH: parts.join(path.delimiter),
    SF_DISABLE_AUTOUPDATE: 'true',
    SF_NO_COLOR: '1',
    NO_COLOR: '1'
  }
}

export const defaultCommandRunner: CommandRunner = (command, args, options) =>
  new Promise((resolve) => {
    const useProcessGroup = process.platform !== 'win32'
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: buildEnv(),
      detached: useProcessGroup,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    let stdout = ''
    let stderr = ''
    let settled = false
    let cancelled = false

    const killTree = (sig: NodeJS.Signals) => {
      if (!child.pid) return
      try {
        if (useProcessGroup) {
          process.kill(-child.pid, sig)
        } else {
          child.kill(sig)
        }
      } catch {
        try {
          child.kill(sig)
        } catch {
          // Already exited.
        }
      }
    }

    const finish = (exitCode: number | null) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (options.signal) options.signal.removeEventListener('abort', onAbort)
      resolve({ stdout, stderr, exitCode, cancelled })
    }

    const onAbort = () => {
      cancelled = true
      killTree('SIGTERM')
      setTimeout(() => {
        if (!settled) killTree('SIGKILL')
      }, 1500).unref()
    }

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort()
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true })
      }
    }

    const timer =
      options.timeoutMs && options.timeoutMs > 0
        ? setTimeout(() => {
            stderr += `\nCommand timed out after ${Math.round(options.timeoutMs! / 1000)}s.`
            killTree('SIGTERM')
          }, options.timeoutMs)
        : null

    child.stdout.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
    })
    child.on('error', (err) => {
      stderr += (stderr ? '\n' : '') + err.message
      finish(1)
    })
    child.on('close', (code) => {
      finish(code)
    })
  })

/** Extracts JSON even when Salesforce CLI prints update warnings before/after the JSON payload. */
export function parseCliJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    const start = trimmed.indexOf('{')
    const end = trimmed.lastIndexOf('}')
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as Record<string, unknown>
      } catch {
        return null
      }
    }
    return null
  }
}

export function findSfdxProject(workspacePath: string): { isSfdx: boolean; packageDirs: string[] } {
  const projectFile = path.join(workspacePath, 'sfdx-project.json')
  if (!existsSync(projectFile)) {
    return { isSfdx: false, packageDirs: [] }
  }
  try {
    const parsed = JSON.parse(readFileSync(projectFile, 'utf8')) as {
      packageDirectories?: { path?: string }[]
    }
    const dirs = (parsed.packageDirectories ?? [])
      .map((d) => d.path?.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
      .filter((d): d is string => Boolean(d))
    return { isSfdx: true, packageDirs: dirs.length > 0 ? dirs : ['force-app'] }
  } catch {
    return { isSfdx: true, packageDirs: ['force-app'] }
  }
}

export function readTargetOrgFromConfig(repoPath: string): string | null {
  const sfConfigPath = path.join(repoPath, '.sf', 'config.json')
  if (existsSync(sfConfigPath)) {
    try {
      const data = JSON.parse(readFileSync(sfConfigPath, 'utf8')) as Record<string, unknown>
      if (typeof data['target-org'] === 'string' && data['target-org'].trim()) {
        return data['target-org'].trim()
      }
    } catch {
      // Ignore malformed local config and try legacy file below.
    }
  }
  const sfdxConfigPath = path.join(repoPath, '.sfdx', 'sfdx-config.json')
  if (existsSync(sfdxConfigPath)) {
    try {
      const data = JSON.parse(readFileSync(sfdxConfigPath, 'utf8')) as Record<string, unknown>
      if (typeof data.defaultusername === 'string' && data.defaultusername.trim()) {
        return data.defaultusername.trim()
      }
    } catch {
      // Ignore malformed legacy config.
    }
  }
  return null
}

export function writeTargetOrgToConfig(workspacePath: string, targetOrg: string): void {
  const sfDir = path.join(workspacePath, '.sf')
  const sfConfigPath = path.join(sfDir, 'config.json')
  let existing: Record<string, unknown> = {}
  if (existsSync(sfConfigPath)) {
    try {
      const parsed = JSON.parse(readFileSync(sfConfigPath, 'utf8'))
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        existing = parsed as Record<string, unknown>
      }
    } catch {
      existing = {}
    }
  }
  mkdirSync(sfDir, { recursive: true })
  existing['target-org'] = targetOrg
  writeFileSync(sfConfigPath, JSON.stringify(existing, null, 2) + '\n', 'utf8')
}

/** For a git worktree, resolves the parent repository root containing the shared `.git` directory. */
export async function findMainRepoPath(
  workspacePath: string,
  runner: CommandRunner = defaultCommandRunner
): Promise<string | null> {
  const res = await runner('git', ['rev-parse', '--git-common-dir'], {
    cwd: workspacePath,
    timeoutMs: 5000
  })
  if (res.exitCode !== 0) return null
  const commonDir = res.stdout.trim()
  if (!commonDir) return null
  const absCommonDir = path.isAbsolute(commonDir)
    ? commonDir
    : path.resolve(workspacePath, commonDir)
  const mainRoot = path.dirname(absCommonDir)
  if (path.resolve(mainRoot) === path.resolve(workspacePath)) {
    return null
  }
  return mainRoot
}

export async function inheritTargetOrgFromMainRepo(
  workspacePath: string,
  runner: CommandRunner = defaultCommandRunner
): Promise<{ inherited: boolean; targetOrg: string | null }> {
  const existing = readTargetOrgFromConfig(workspacePath)
  if (existing) return { inherited: false, targetOrg: existing }
  const mainRepo = await findMainRepoPath(workspacePath, runner)
  if (!mainRepo) return { inherited: false, targetOrg: null }
  const mainOrg = readTargetOrgFromConfig(mainRepo)
  if (!mainOrg) return { inherited: false, targetOrg: null }
  writeTargetOrgToConfig(workspacePath, mainOrg)
  return { inherited: true, targetOrg: mainOrg }
}

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value && typeof value === 'object') return [value as T]
  return []
}

function normalizeOrgRecord(raw: Record<string, unknown>, bucket: string): SfOrg | null {
  const username = typeof raw.username === 'string' ? raw.username.trim() : ''
  if (!username) return null
  const alias = typeof raw.alias === 'string' && raw.alias.trim() ? raw.alias.trim() : null
  const isScratch = Boolean(raw.isScratch) || bucket === 'scratchOrgs'
  const isSandbox = Boolean(raw.isSandbox) || bucket === 'sandboxes'
  const isDevHub = Boolean(raw.isDevHub) || bucket === 'devHubs'
  let category: OrgCategory = 'org'
  if (isScratch) category = 'scratch'
  else if (isSandbox) category = 'sandbox'
  else if (isDevHub) category = 'devhub'

  return {
    target: alias ?? username,
    alias,
    username,
    orgId: typeof raw.orgId === 'string' ? raw.orgId : null,
    instanceUrl: typeof raw.instanceUrl === 'string' ? raw.instanceUrl : null,
    category,
    isSandbox,
    isScratch,
    isDevHub,
    isProductionLike: !isSandbox && !isScratch,
    connectedStatus: typeof raw.connectedStatus === 'string' ? raw.connectedStatus : null
  }
}

export async function listOrgs(
  cwd: string,
  sfExecutable = 'sf',
  runner: CommandRunner = defaultCommandRunner
): Promise<{ orgs: SfOrg[]; error: string | null }> {
  const res = await runner(sfExecutable, ['org', 'list', '--all', '--json'], {
    cwd,
    timeoutMs: 25_000
  })
  const parsed = parseCliJson(res.stdout) ?? parseCliJson(res.stderr)
  if (!parsed || typeof parsed.result !== 'object' || parsed.result === null) {
    const message =
      (parsed && typeof parsed.message === 'string' ? parsed.message : null) ??
      res.stderr.trim() ??
      'Failed to run `sf org list`.'
    return { orgs: [], error: message || 'Failed to run `sf org list`.' }
  }

  const result = parsed.result as Record<string, unknown>
  const buckets = ['sandboxes', 'scratchOrgs', 'nonScratchOrgs', 'devHubs', 'other']
  const byUsername = new Map<string, SfOrg>()

  for (const bucket of buckets) {
    for (const item of asArray<Record<string, unknown>>(result[bucket])) {
      const org = normalizeOrgRecord(item, bucket)
      if (!org) continue
      const existing = byUsername.get(org.username)
      if (!existing) {
        byUsername.set(org.username, org)
      } else {
        // Merge flags when the same org appears in both `devHubs` and `nonScratchOrgs`/`other`.
        byUsername.set(org.username, {
          ...existing,
          alias: existing.alias ?? org.alias,
          target: existing.alias ?? org.alias ?? existing.username,
          isSandbox: existing.isSandbox || org.isSandbox,
          isScratch: existing.isScratch || org.isScratch,
          isDevHub: existing.isDevHub || org.isDevHub,
          isProductionLike: !(existing.isSandbox || org.isSandbox || existing.isScratch || org.isScratch),
          connectedStatus: existing.connectedStatus ?? org.connectedStatus
        })
      }
    }
  }

  const orgs = Array.from(byUsername.values()).sort((a, b) => {
    // Sandboxes and scratch orgs first so safer dev targets are easiest to pick.
    const rank = (o: SfOrg) => (o.isSandbox ? 0 : o.isScratch ? 1 : o.isDevHub ? 2 : 3)
    const r = rank(a) - rank(b)
    if (r !== 0) return r
    return a.target.localeCompare(b.target)
  })

  return { orgs, error: null }
}

/** Reads `~/.sfdx/alias.json` (0ms local read) and returns a map of username -> current alias. */
export function readLiveAliasesByUsername(): Map<string, string> {
  const byUsername = new Map<string, string>()
  const aliasFile = path.join(os.homedir(), '.sfdx', 'alias.json')
  if (!existsSync(aliasFile)) return byUsername
  try {
    const parsed = JSON.parse(readFileSync(aliasFile, 'utf8')) as {
      orgs?: Record<string, string>
    }
    if (parsed.orgs && typeof parsed.orgs === 'object') {
      for (const [alias, username] of Object.entries(parsed.orgs)) {
        if (typeof username === 'string' && username.trim()) {
          byUsername.set(username.trim().toLowerCase(), alias)
        }
      }
    }
  } catch {
    // Ignore malformed alias file.
  }
  return byUsername
}

/** Updates cached org aliases against live `~/.sfdx/alias.json` so renamed aliases never go stale. */
export function reconcileOrgAliases(orgs: SfOrg[], liveByUsername = readLiveAliasesByUsername()): SfOrg[] {
  if (liveByUsername.size === 0) return orgs
  return orgs
    .map((org) => {
      const key = org.username.toLowerCase()
      if (!liveByUsername.has(key)) return org
      const liveAlias = liveByUsername.get(key)!
      return {
        ...org,
        alias: liveAlias,
        target: liveAlias
      }
    })
    .sort((a, b) => {
      const rank = (o: SfOrg) => (o.isSandbox ? 0 : o.isScratch ? 1 : o.isDevHub ? 2 : 3)
      const r = rank(a) - rank(b)
      if (r !== 0) return r
      return a.target.localeCompare(b.target)
    })
}

const BUNDLE_FOLDERS = new Set(['lwc', 'aura', 'experiences', 'digitalExperiences'])
const PAIRED_SOURCE_EXTENSIONS = new Set([
  '.cls',
  '.trigger',
  '.page',
  '.component',
  '.email',
  '.resource'
])
const IGNORED_BASENAMES = new Set(['.DS_Store', 'Thumbs.db'])

function isInsidePackageDir(filePath: string, packageDirs: string[]): boolean {
  return packageDirs.some((dir) => filePath === dir || filePath.startsWith(`${dir}/`))
}

/** Converts a raw metadata file path into a clean deployable entry (deduplicating meta-xml & LWC bundles). */
export function toMetadataChange(
  rawPath: string,
  status: FileChangeStatus,
  packageDirs: string[]
): MetadataChange | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (!normalized || !isInsidePackageDir(normalized, packageDirs)) return null
  const base = path.posix.basename(normalized)
  if (IGNORED_BASENAMES.has(base)) return null
  // Skip Jest tests inside lwc/__tests__/
  if (normalized.includes('/__tests__/') || normalized.includes('/__mocks__/')) return null

  const segments = normalized.split('/')
  // Find the metadata type directory (typically after `default/` or after packageDir)
  const defaultIdx = segments.indexOf('default')
  const kindIdx = defaultIdx >= 0 && defaultIdx + 1 < segments.length ? defaultIdx + 1 : 1
  const kind = segments[kindIdx] ?? 'metadata'

  // For LWC / Aura bundles, deploy the bundle directory so html/js/css/meta stay together.
  if (BUNDLE_FOLDERS.has(kind) && segments.length > kindIdx + 1) {
    const bundleDir = segments.slice(0, kindIdx + 2).join('/')
    const bundleName = segments[kindIdx + 1]
    return {
      path: normalized,
      deployPath: bundleDir,
      label: `${kind}/${bundleName}`,
      kind,
      status
    }
  }

  // Pair `.cls-meta.xml` / `.trigger-meta.xml` / `.page-meta.xml` etc. back to their primary source file,
  // while keeping XML-only metadata (`*.assignmentRules-meta.xml`, `*.flow-meta.xml`, `*.field-meta.xml`) intact.
  let deployPath = normalized
  let label = base
  if (normalized.endsWith('-meta.xml')) {
    const primary = normalized.slice(0, -'-meta.xml'.length)
    const primaryExt = path.posix.extname(primary).toLowerCase()
    if (PAIRED_SOURCE_EXTENSIONS.has(primaryExt)) {
      deployPath = primary
      label = path.posix.basename(primary)
    } else {
      label = path.posix.basename(primary)
    }
  }

  return {
    path: normalized,
    deployPath,
    label,
    kind,
    status
  }
}

function dedupeMetadataChanges(items: MetadataChange[]): MetadataChange[] {
  const byDeployPath = new Map<string, MetadataChange>()
  for (const item of items) {
    const existing = byDeployPath.get(item.deployPath)
    if (!existing) {
      byDeployPath.set(item.deployPath, item)
    } else if (existing.path.endsWith('-meta.xml') && !item.path.endsWith('-meta.xml')) {
      // Prefer the primary source file path over its `-meta.xml` companion for editor.open.
      byDeployPath.set(item.deployPath, item)
    }
  }
  return Array.from(byDeployPath.values()).sort((a, b) => a.deployPath.localeCompare(b.deployPath))
}

export function parseGitStatusPorcelain(stdout: string, packageDirs: string[]): MetadataChange[] {
  const changes: MetadataChange[] = []
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.replace(/\r$/, '')
    if (line.length < 4) continue
    const code = line.slice(0, 2)
    // Skip deleted files — `sf project deploy start` cannot deploy deleted paths.
    if (code.includes('D')) continue

    let filePart = line.slice(3).trim()
    if (filePart.includes(' -> ')) {
      filePart = filePart.split(' -> ').pop()!.trim()
    }
    if (filePart.startsWith('"') && filePart.endsWith('"')) {
      filePart = filePart.slice(1, -1)
    }

    let status: FileChangeStatus = 'modified'
    if (code === '??') status = 'untracked'
    else if (code.includes('A')) status = 'added'
    else if (code.includes('R')) status = 'renamed'

    const entry = toMetadataChange(filePart, status, packageDirs)
    if (entry) changes.push(entry)
  }
  return dedupeMetadataChanges(changes)
}

export async function listWorkingMetadataChanges(
  workspacePath: string,
  packageDirs: string[],
  runner: CommandRunner = defaultCommandRunner
): Promise<MetadataChange[]> {
  const res = await runner('git', ['status', '--porcelain=v1', '-uall'], {
    cwd: workspacePath,
    timeoutMs: 8000
  })
  if (res.exitCode !== 0) return []
  return parseGitStatusPorcelain(res.stdout, packageDirs)
}

export async function listBranchMetadataChanges(
  workspacePath: string,
  packageDirs: string[],
  runner: CommandRunner = defaultCommandRunner
): Promise<{ files: MetadataChange[]; baseRef: string | null }> {
  // Find a sensible base ref to diff this worktree branch against.
  const candidates = ['origin/dev', 'origin/main', 'origin/master', 'dev', 'main', 'master']
  let baseRef: string | null = null
  for (const ref of candidates) {
    const check = await runner('git', ['rev-parse', '--verify', '--quiet', ref], {
      cwd: workspacePath,
      timeoutMs: 4000
    })
    if (check.exitCode === 0 && check.stdout.trim()) {
      baseRef = ref
      break
    }
  }
  if (!baseRef) return { files: [], baseRef: null }

  const res = await runner('git', ['diff', '--name-only', '--diff-filter=ACMR', `${baseRef}...HEAD`], {
    cwd: workspacePath,
    timeoutMs: 8000
  })
  if (res.exitCode !== 0) return { files: [], baseRef }

  const changes: MetadataChange[] = []
  for (const rawLine of res.stdout.split('\n')) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    const entry = toMetadataChange(trimmed, 'committed', packageDirs)
    if (entry) changes.push(entry)
  }
  return { files: dedupeMetadataChanges(changes), baseRef }
}

export interface RunDeployParams {
  jobId: string
  workspaceId: string | null
  workspacePath: string
  targetOrg: string
  paths: string[]
  dryRun: boolean
  testLevel?: TestLevel
  tests?: string[]
  sfExecutable?: string
  signal?: AbortSignal
}

export function buildDeployArgs(params: {
  targetOrg: string
  paths: string[]
  dryRun: boolean
  testLevel?: TestLevel
  tests?: string[]
}): string[] {
  const args = ['project', 'deploy', 'start', '--json', '--target-org', params.targetOrg]
  for (const p of params.paths) {
    args.push('--source-dir', p)
  }
  if (params.dryRun) {
    args.push('--dry-run')
  }
  if (params.testLevel) {
    args.push('--test-level', params.testLevel)
  }
  if (params.testLevel === 'RunSpecifiedTests' && params.tests && params.tests.length > 0) {
    for (const t of params.tests) {
      args.push('--tests', t)
    }
  }
  return args
}

function resolveFailureWorkspacePath(
  fileName: string | null,
  fullName: string,
  deployedPaths: string[]
): string | null {
  if (fileName) {
    const normalized = fileName.replace(/\\/g, '/').replace(/^\.\//, '')
    // Direct match when sf returns a workspace-relative path (e.g., force-app/main/default/...)
    const direct = deployedPaths.find(
      (p) => p === normalized || p.endsWith(`/${normalized}`) || normalized.endsWith(`/${p}`)
    )
    if (direct) return direct
    if (normalized.startsWith('force-app/')) return normalized
  }
  const baseName = fullName.split('/').pop() ?? fullName
  if (baseName) {
    const byName = deployedPaths.find((p) => {
      const base = path.posix.basename(p)
      return base === baseName || base.startsWith(`${baseName}.`)
    })
    if (byName) return byName
  }
  return deployedPaths.length === 1 ? deployedPaths[0] : null
}

function formatDurationSeconds(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000))
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function parseDeployOutput(
  params: RunDeployParams,
  output: CommandOutput,
  startedAt: number,
  finishedAt: number
): DeployResult {
  const args = buildDeployArgs(params)
  const cmdLine = `$ ${params.sfExecutable ?? 'sf'} ${args.join(' ')}`
  const duration = formatDurationSeconds(finishedAt - startedAt)

  if (output.cancelled) {
    return {
      jobId: params.jobId,
      workspaceId: params.workspaceId,
      targetOrg: params.targetOrg,
      dryRun: params.dryRun,
      paths: params.paths,
      status: 'cancelled',
      deployId: null,
      deployUrl: null,
      deployedCount: 0,
      totalCount: 0,
      errorCount: 0,
      testErrorCount: 0,
      summary: `${params.dryRun ? 'Dry run' : 'Deployment'} cancelled.`,
      failures: [],
      testFailures: [],
      rawError: null,
      logLines: [cmdLine, `Cancelled after ${duration}.`],
      startedAt,
      finishedAt
    }
  }

  const parsed = parseCliJson(output.stdout) ?? parseCliJson(output.stderr)
  const result = (parsed?.result ?? null) as Record<string, unknown> | null
  const details = (result?.details ?? null) as Record<string, unknown> | null

  const failures: DeployComponentIssue[] = asArray<Record<string, unknown>>(
    details?.componentFailures
  ).map((f) => {
    const fullName = String(f.fullName ?? f.fileName ?? 'Component')
    const fileName = typeof f.fileName === 'string' ? f.fileName : null
    return {
      fullName,
      fileName,
      workspacePath: resolveFailureWorkspacePath(fileName, fullName, params.paths),
      componentType: typeof f.componentType === 'string' ? f.componentType : null,
      problem: String(f.problem ?? 'Deployment error'),
      lineNumber: typeof f.lineNumber === 'number' ? f.lineNumber : null,
      columnNumber: typeof f.columnNumber === 'number' ? f.columnNumber : null
    }
  })

  const testResult = (details?.runTestResult ?? null) as Record<string, unknown> | null
  const testFailures: DeployTestFailure[] = asArray<Record<string, unknown>>(
    testResult?.failures
  ).map((tf) => ({
    className: String(tf.name ?? 'Test'),
    methodName: String(tf.methodName ?? ''),
    message: String(tf.message ?? 'Test failed')
  }))

  const deployedCount =
    typeof result?.numberComponentsDeployed === 'number' ? result.numberComponentsDeployed : 0
  const totalCount =
    typeof result?.numberComponentsTotal === 'number' ? result.numberComponentsTotal : 0
  const errorCount =
    typeof result?.numberComponentErrors === 'number'
      ? result.numberComponentErrors
      : failures.length
  const testErrorCount =
    typeof result?.numberTestErrors === 'number' ? result.numberTestErrors : testFailures.length

  const succeeded =
    output.exitCode === 0 &&
    parsed?.status === 0 &&
    (result?.success === undefined || Boolean(result.success)) &&
    errorCount === 0 &&
    testErrorCount === 0

  const deployId = typeof result?.id === 'string' ? result.id : null
  const deployUrl = typeof result?.deployUrl === 'string' ? result.deployUrl : null
  const cliMessage = typeof parsed?.message === 'string' ? parsed.message : null
  const rawError = !succeeded
    ? (cliMessage ?? (output.stderr.trim() || output.stdout.trim() || 'Deployment failed.'))
    : null

  const modeLabel = params.dryRun ? 'Dry run' : 'Deployment'
  const summary = succeeded
    ? `${modeLabel} succeeded to ${params.targetOrg} (${deployedCount}/${totalCount || deployedCount} components).`
    : `${modeLabel} failed on ${params.targetOrg}${
        errorCount > 0 ? ` (${errorCount} component error${errorCount === 1 ? '' : 's'})` : ''
      }${
        testErrorCount > 0 ? ` (${testErrorCount} test failure${testErrorCount === 1 ? '' : 's'})` : ''
      }.`

  const logLines: string[] = [cmdLine]
  if (deployId) logLines.push(`Deploy ID: ${deployId}`)
  logLines.push(
    `Target: ${params.targetOrg} · Mode: ${params.dryRun ? 'Dry run' : 'Deploy'} · Duration: ${duration}`
  )
  logLines.push(`Result: ${summary}`)
  for (const f of failures) {
    const loc = f.lineNumber
      ? `:${f.lineNumber}${f.columnNumber ? `:${f.columnNumber}` : ''}`
      : ''
    logLines.push(`ERROR ${f.fullName}${loc} — ${f.problem}`)
  }
  for (const tf of testFailures) {
    logLines.push(`TEST FAIL ${tf.className}.${tf.methodName} — ${tf.message}`)
  }
  if (rawError && failures.length === 0 && testFailures.length === 0) {
    logLines.push(rawError)
  }

  return {
    jobId: params.jobId,
    workspaceId: params.workspaceId,
    targetOrg: params.targetOrg,
    dryRun: params.dryRun,
    paths: params.paths,
    status: succeeded ? 'succeeded' : 'failed',
    deployId,
    deployUrl,
    deployedCount,
    totalCount,
    errorCount,
    testErrorCount,
    summary,
    failures,
    testFailures,
    rawError,
    logLines,
    startedAt,
    finishedAt
  }
}

export async function runDeploy(
  params: RunDeployParams,
  runner: CommandRunner = defaultCommandRunner
): Promise<DeployResult> {
  const startedAt = Date.now()
  const args = buildDeployArgs(params)
  const output = await runner(params.sfExecutable ?? 'sf', args, {
    cwd: params.workspacePath,
    signal: params.signal,
    timeoutMs: 10 * 60 * 1000
  })
  return parseDeployOutput(params, output, startedAt, Date.now())
}

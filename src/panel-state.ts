// Pure UI state derivation and formatting helpers for the Salesforce Deploy panel.
// Free of DOM and Orca imports so everything here is fast to unit test in Node.
import type {
  DeployJob,
  DeployResult,
  MetadataChange,
  SfOrg,
  TestLevel,
  WorkspaceState
} from './types'

export type TabKey = 'working' | 'branch' | 'custom'

export type MetadataIconKind =
  | 'apex'
  | 'trigger'
  | 'lwc'
  | 'aura'
  | 'flow'
  | 'object'
  | 'xml'
  | 'file'

export interface PendingProdConfirm {
  targetOrg: string
  paths: string[]
  testLevel?: TestLevel
}

export type BannerTone = 'ready' | 'deploying' | 'success' | 'failure' | 'warning'

export interface BannerViewModel {
  tone: BannerTone
  title: string
  subtitle: string
  elapsedText: string | null
  showCancel: boolean
  showProgress: boolean
  /** 0..100 when real progress counts exist; null for indeterminate animation. */
  progressPercent: number | null
  isProdConfirm: boolean
}

export function formatElapsed(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000))
  const mins = Math.floor(totalSeconds / 60)
  const secs = totalSeconds % 60
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

export function resolveMetadataIconKind(file: Pick<MetadataChange, 'kind' | 'label' | 'path'>): MetadataIconKind {
  const lowerKind = file.kind.toLowerCase()
  const lowerLabel = file.label.toLowerCase()
  const lowerPath = file.path.toLowerCase()

  if (lowerKind === 'classes' || lowerLabel.endsWith('.cls')) return 'apex'
  if (lowerKind === 'triggers' || lowerLabel.endsWith('.trigger')) return 'trigger'
  if (lowerKind === 'lwc') return 'lwc'
  if (lowerKind === 'aura') return 'aura'
  if (lowerKind === 'flows' || lowerPath.includes('.flow-meta.xml')) return 'flow'
  if (
    lowerKind === 'objects' ||
    lowerKind === 'fields' ||
    lowerPath.includes('.object-meta.xml') ||
    lowerPath.includes('.field-meta.xml')
  ) {
    return 'object'
  }
  if (lowerPath.endsWith('.xml')) return 'xml'
  return 'file'
}

export function findOrgMeta(orgs: SfOrg[], targetOrg: string | null): SfOrg | null {
  if (!targetOrg) return null
  return (
    orgs.find((o) => o.target === targetOrg || o.username === targetOrg || o.alias === targetOrg) ??
    null
  )
}

export function getOrgEnvBadge(
  targetOrg: string | null,
  orgMeta: SfOrg | null
): { label: string; kind: 'sandbox' | 'scratch' | 'prod' | 'unset' } {
  if (!targetOrg) return { label: 'Unset', kind: 'unset' }
  if (orgMeta?.isScratch) return { label: 'Scratch', kind: 'scratch' }
  if (orgMeta?.isProductionLike) return { label: 'Prod', kind: 'prod' }
  return { label: 'Sandbox', kind: 'sandbox' }
}

export function pluralizeFiles(count: number): string {
  return count === 1 ? '1 file' : `${count} files`
}

/** Keeps user selections synced when files appear/disappear without overriding manual toggles. */
export function reconcileSelection(
  currentSelected: ReadonlySet<string>,
  files: readonly MetadataChange[],
  hasUserInteracted: boolean
): Set<string> {
  const valid = new Set(files.map((f) => f.deployPath))
  const next = new Set<string>()
  for (const path of currentSelected) {
    if (valid.has(path)) next.add(path)
  }
  // On first load of a non-empty list, select the first file (or all if 1) only if nothing interacted yet.
  if (!hasUserInteracted && next.size === 0 && files.length === 1) {
    next.add(files[0].deployPath)
  }
  return next
}

export function deriveBannerState(params: {
  state: WorkspaceState
  selectedCount: number
  pendingProdConfirm: PendingProdConfirm | null
  actionError: string | null
  nowMs: number
  dismissedResultJobId: string | null
}): BannerViewModel {
  const { state, selectedCount, pendingProdConfirm, actionError, nowMs, dismissedResultJobId } =
    params
  const target = state.targetOrg

  if (pendingProdConfirm) {
    return {
      tone: 'warning',
      title: 'Confirm non-sandbox deploy',
      subtitle: `${pluralizeFiles(pendingProdConfirm.paths.length)} → ${pendingProdConfirm.targetOrg}`,
      elapsedText: null,
      showCancel: false,
      showProgress: false,
      progressPercent: null,
      isProdConfirm: true
    }
  }

  if (state.activeJob) {
    const job = state.activeJob
    const verb = job.dryRun ? 'Dry-running' : 'Deploying'
    const progress =
      job.progress && job.progress.total > 0
        ? Math.min(100, Math.round((job.progress.deployed / job.progress.total) * 100))
        : null
    const testSuffix = job.testLevel ? ` · ${job.testLevel}` : ''
    return {
      tone: 'deploying',
      title: `${verb} ${pluralizeFiles(job.paths.length)}`,
      subtitle: `${
        job.paths.length === 1 ? job.paths[0].split('/').pop() : pluralizeFiles(job.paths.length)
      } → ${job.targetOrg}${testSuffix}`,
      elapsedText: formatElapsed(nowMs - job.startedAt),
      showCancel: true,
      showProgress: true,
      progressPercent: progress,
      isProdConfirm: false
    }
  }

  if (actionError) {
    return {
      tone: 'failure',
      title: 'Action failed',
      subtitle: actionError,
      elapsedText: null,
      showCancel: false,
      showProgress: false,
      progressPercent: null,
      isProdConfirm: false
    }
  }

  const last = state.lastResult
  if (last && last.jobId !== dismissedResultJobId) {
    const duration = formatElapsed(last.finishedAt - last.startedAt)
    const countText = pluralizeFiles(last.paths.length)
    if (last.status === 'succeeded') {
      return {
        tone: 'success',
        title: last.dryRun ? 'Dry run successful' : 'Deployment successful',
        subtitle: `${countText} → ${last.targetOrg}`,
        elapsedText: duration,
        showCancel: false,
        showProgress: false,
        progressPercent: null,
        isProdConfirm: false
      }
    }
    if (last.status === 'failed') {
      const totalIssues = last.errorCount + last.testErrorCount
      const errPrefix =
        totalIssues > 0 ? `${totalIssues} error${totalIssues === 1 ? '' : 's'} · ` : ''
      return {
        tone: 'failure',
        title: last.dryRun ? 'Dry run failed' : 'Deployment failed',
        subtitle: `${errPrefix}${countText} → ${last.targetOrg}`,
        elapsedText: duration,
        showCancel: false,
        showProgress: false,
        progressPercent: null,
        isProdConfirm: false
      }
    }
    if (last.status === 'cancelled') {
      return {
        tone: 'warning',
        title: last.dryRun ? 'Dry run cancelled' : 'Deployment cancelled',
        subtitle: `${countText} → ${last.targetOrg}`,
        elapsedText: duration,
        showCancel: false,
        showProgress: false,
        progressPercent: null,
        isProdConfirm: false
      }
    }
  }

  if (!target) {
    return {
      tone: 'warning',
      title: 'No target org selected',
      subtitle: state.mainRepoTargetOrg
        ? `Pick an org or inherit ${state.mainRepoTargetOrg}`
        : 'Select a target org above to deploy',
      elapsedText: null,
      showCancel: false,
      showProgress: false,
      progressPercent: null,
      isProdConfirm: false
    }
  }

  return {
    tone: 'ready',
    title: 'Ready to deploy',
    subtitle:
      selectedCount > 0 ? `${pluralizeFiles(selectedCount)} → ${target}` : `Select files → ${target}`,
    elapsedText: null,
    showCancel: false,
    showProgress: false,
    progressPercent: null,
    isProdConfirm: false
  }
}

export function buildCopyableLog(result: DeployResult | null, activeJob: DeployJob | null): string {
  if (activeJob) {
    const mode = activeJob.dryRun ? 'Dry run' : 'Deploy'
    return [
      `${mode} in progress → ${activeJob.targetOrg}`,
      `Paths (${activeJob.paths.length}):`,
      ...activeJob.paths.map((p) => `  - ${p}`)
    ].join('\n')
  }
  if (!result) return 'No deployments run in this workspace yet.'
  if (result.logLines && result.logLines.length > 0) {
    return result.logLines.join('\n')
  }
  const lines = [result.summary]
  for (const f of result.failures) {
    lines.push(`${f.fullName}${f.lineNumber ? `:${f.lineNumber}` : ''} — ${f.problem}`)
  }
  for (const tf of result.testFailures) {
    lines.push(`${tf.className}.${tf.methodName} — ${tf.message}`)
  }
  if (result.rawError && result.failures.length === 0 && result.testFailures.length === 0) {
    lines.push(result.rawError)
  }
  return lines.join('\n')
}

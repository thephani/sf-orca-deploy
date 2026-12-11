// Compact IDE-style Salesforce Deploy HTML panel (no build step; Orca transpiles TypeScript).
import type {} from 'orca/frame'
import type {} from './protocol'
import {
  buildCopyableLog,
  deriveBannerState,
  findOrgMeta,
  getOrgEnvBadge,
  reconcileSelection,
  resolveMetadataIconKind,
  type MetadataIconKind,
  type PendingProdConfirm,
  type TabKey
} from './panel-state'
import type { MetadataChange, TestLevel, WorkspaceState } from './types'

interface RowMenuState {
  file: MetadataChange
  top: number
  right: number
}

const app = document.getElementById('app') as HTMLDivElement

let state: WorkspaceState | null = null
let loading = true
let refreshingOrgs = false
let actionError: string | null = null
let activeTab: TabKey = 'working'
let tabAutoPickedForWorkspace: string | null = null

let workingSelected = new Set<string>()
let branchSelected = new Set<string>()
let workingInteracted = false
let branchInteracted = false

let customPath = ''
let customTestLevel: 'default' | TestLevel = 'default'
let pendingProdConfirm: PendingProdConfirm | null = null
let dismissedResultJobId: string | null = null

let orgMenuOpen = false
let rowMenu: RowMenuState | null = null
let logExpanded = false
let lastAutoExpandedJobId: string | null = null
let copyFeedbackUntil = 0
let timerHandle: number | null = null

const ICONS = {
  cloud: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>`,
  refresh: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/></svg>`,
  branch: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><line x1="6" x2="6" y1="3" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>`,
  chevronDown: `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
  chevronRight: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`,
  checkOutline: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/></svg>`,
  checkFilled: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm4.7 8.3-5.2 5.2a1 1 0 0 1-1.4 0l-2.4-2.4a1 1 0 1 1 1.4-1.4l1.7 1.7 4.5-4.5a1 1 0 1 1 1.4 1.4Z"/></svg>`,
  errorFilled: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Zm3.7 12.3a1 1 0 0 1-1.4 1.4L12 13.4l-2.3 2.3a1 1 0 0 1-1.4-1.4l2.3-2.3-2.3-2.3a1 1 0 0 1 1.4-1.4l2.3 2.3 2.3-2.3a1 1 0 0 1 1.4 1.4L13.4 12Z"/></svg>`,
  warning: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
  spinner: `<svg class="sf-spinner" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`,
  stop: `<svg width="10" height="10" viewBox="0 0 12 12" fill="currentColor"><rect x="1.5" y="1.5" width="9" height="9" rx="1.5"/></svg>`,
  more: `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`,
  copy: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>`,
  checkSmall: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`
}

function metadataSvg(kind: MetadataIconKind): string {
  switch (kind) {
    case 'apex':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/><line x1="14" x2="10" y1="4" y2="20"/></svg>`
    case 'trigger':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2 4.5 13.5h6L9.5 22 19.5 10.5h-6L13 2Z"/></svg>`
    case 'lwc':
    case 'aura':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`
    case 'flow':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="6" r="3"/><circle cx="12" cy="18" r="3"/><path d="M8.5 7.5 11 15"/><path d="M15.5 7.5 13 15"/></svg>`
    case 'object':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/></svg>`
    case 'xml':
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="m10 13-2 2 2 2"/><path d="m14 17 2-2-2-2"/></svg>`
    default:
      return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function syncTimer(): void {
  const needsTimer = Boolean(state?.activeJob)
  if (needsTimer && timerHandle === null) {
    timerHandle = window.setInterval(() => {
      const timerEl = document.querySelector('[data-live-timer="true"]')
      if (timerEl && state?.activeJob) {
        const ms = Date.now() - state.activeJob.startedAt
        const total = Math.max(0, Math.floor(ms / 1000))
        const m = String(Math.floor(total / 60)).padStart(2, '0')
        const s = String(total % 60).padStart(2, '0')
        timerEl.textContent = `${m}:${s}`
      } else {
        syncTimer()
      }
    }, 1000)
  } else if (!needsTimer && timerHandle !== null) {
    window.clearInterval(timerHandle)
    timerHandle = null
  }
}

function applyWorkspaceState(next: WorkspaceState): void {
  const prevWsId = state?.workspace?.id ?? null
  const nextWsId = next.workspace?.id ?? null
  if (prevWsId !== nextWsId) {
    workingSelected = new Set()
    branchSelected = new Set()
    workingInteracted = false
    branchInteracted = false
    pendingProdConfirm = null
    dismissedResultJobId = null
    orgMenuOpen = false
    rowMenu = null
    tabAutoPickedForWorkspace = null
  }

  state = next
  loading = false

  // If the current workspace only has Branch files (like the reference screens), default to Branch once.
  if (nextWsId && tabAutoPickedForWorkspace !== nextWsId) {
    tabAutoPickedForWorkspace = nextWsId
    if (next.workingFiles.length === 0 && next.branchFiles.length > 0 && activeTab === 'working') {
      activeTab = 'branch'
    }
  }

  workingSelected = reconcileSelection(workingSelected, next.workingFiles, workingInteracted)
  branchSelected = reconcileSelection(branchSelected, next.branchFiles, branchInteracted)

  // Auto-expand Deployment log on failure.
  if (
    next.lastResult &&
    next.lastResult.status === 'failed' &&
    next.lastResult.jobId !== lastAutoExpandedJobId
  ) {
    lastAutoExpandedJobId = next.lastResult.jobId
    logExpanded = true
  }

  syncTimer()
  render()
}

async function fetchState(refreshOrgs = false): Promise<void> {
  if (refreshOrgs) refreshingOrgs = true
  actionError = null
  render()
  try {
    const next = await orca.plugin.request('sf.workspace.state', { refreshOrgs })
    applyWorkspaceState(next)
  } catch (err) {
    loading = false
    actionError = err instanceof Error ? err.message : 'Failed to load Salesforce workspace.'
    render()
  } finally {
    refreshingOrgs = false
    render()
  }
}

async function handleRefreshOrgs(): Promise<void> {
  refreshingOrgs = true
  actionError = null
  render()
  try {
    const next = await orca.plugin.request('sf.orgs.refresh')
    applyWorkspaceState(next)
  } catch (err) {
    actionError = err instanceof Error ? err.message : 'Failed to refresh orgs.'
    render()
  } finally {
    refreshingOrgs = false
    render()
  }
}

async function handleSelectOrg(targetOrg: string): Promise<void> {
  orgMenuOpen = false
  actionError = null
  pendingProdConfirm = null
  render()
  try {
    const next = await orca.plugin.request('sf.org.set', { targetOrg })
    applyWorkspaceState(next)
  } catch (err) {
    actionError = err instanceof Error ? err.message : 'Failed to set target org.'
    render()
  }
}

async function handleInheritOrg(): Promise<void> {
  orgMenuOpen = false
  actionError = null
  render()
  try {
    const next = await orca.plugin.request('sf.org.inherit')
    applyWorkspaceState(next)
  } catch (err) {
    actionError = err instanceof Error ? err.message : 'Failed to inherit target org.'
    render()
  }
}

async function triggerDeploy(
  paths: string[],
  dryRun: boolean,
  options: { confirmProd?: boolean; testLevel?: TestLevel } = {}
): Promise<void> {
  rowMenu = null
  orgMenuOpen = false
  actionError = null
  dismissedResultJobId = null
  const payload: {
    paths: string[]
    dryRun: boolean
    confirmProd: boolean
    testLevel?: TestLevel
  } = {
    paths,
    dryRun,
    confirmProd: Boolean(options.confirmProd)
  }
  if (options.testLevel) payload.testLevel = options.testLevel
  try {
    const res = await orca.plugin.request('sf.deploy.start', payload)
    if (res.needsProdConfirm && res.targetOrg) {
      pendingProdConfirm = {
        targetOrg: res.targetOrg,
        paths,
        testLevel: options.testLevel
      }
      render()
      return
    }
    pendingProdConfirm = null
    if (!res.started && res.error) {
      actionError = res.error
    }
    render()
  } catch (err) {
    actionError = err instanceof Error ? err.message : 'Failed to start deployment.'
    render()
  }
}

async function handleCancelDeploy(): Promise<void> {
  try {
    await orca.plugin.request('sf.deploy.cancel')
  } catch (err) {
    actionError = err instanceof Error ? err.message : 'Failed to cancel deployment.'
    render()
  }
}

async function handleOpenFile(filePath: string): Promise<void> {
  rowMenu = null
  render()
  try {
    await orca.plugin.request('sf.file.open', { path: filePath })
  } catch {
    // Ignore if Orca cannot open path.
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.position = 'fixed'
    ta.style.opacity = '0'
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
}

function activeTabFiles(): MetadataChange[] {
  if (!state) return []
  return activeTab === 'working' ? state.workingFiles : activeTab === 'branch' ? state.branchFiles : []
}

function activeTabSelection(): Set<string> {
  return activeTab === 'working' ? workingSelected : branchSelected
}

function getTargetPathsForFooter(): { paths: string[]; testLevel?: TestLevel } {
  if (activeTab === 'custom') {
    const trimmed = customPath.trim()
    return {
      paths: trimmed ? [trimmed] : [],
      testLevel: customTestLevel === 'default' ? undefined : customTestLevel
    }
  }
  const files = activeTabFiles()
  const sel = activeTabSelection()
  return {
    paths: files.filter((f) => sel.has(f.deployPath)).map((f) => f.deployPath)
  }
}

function renderBanner(): string {
  if (!state) return ''
  const footerTargets = getTargetPathsForFooter()
  const vm = deriveBannerState({
    state,
    selectedCount: footerTargets.paths.length,
    pendingProdConfirm,
    actionError,
    nowMs: Date.now(),
    dismissedResultJobId
  })

  const icon =
    vm.tone === 'deploying'
      ? ICONS.spinner
      : vm.tone === 'success'
        ? ICONS.checkFilled
        : vm.tone === 'failure'
          ? ICONS.errorFilled
          : vm.tone === 'warning'
            ? ICONS.warning
            : ICONS.checkOutline

  const progressBar = vm.showProgress
    ? `<div class="sf-progress-track" role="progressbar" ${
        vm.progressPercent !== null
          ? `aria-valuenow="${vm.progressPercent}" aria-valuemin="0" aria-valuemax="100"`
          : 'aria-label="Deployment in progress"'
      }><div class="sf-progress-fill ${vm.progressPercent === null ? 'indeterminate' : ''}" ${
        vm.progressPercent !== null ? `style="width:${vm.progressPercent}%"` : ''
      }></div></div>`
    : ''

  const prodActions =
    vm.isProdConfirm && pendingProdConfirm
      ? `<div class="sf-banner-actions">
          <button type="button" class="sf-btn sf-btn-sm sf-btn-danger" data-action="confirm-prod">Confirm deploy</button>
          <button type="button" class="sf-btn sf-btn-sm sf-btn-ghost" data-action="dismiss-prod">Cancel</button>
        </div>`
      : ''

  return `
    <div class="sf-banner ${vm.tone}">
      <div class="sf-banner-top">
        <div class="sf-banner-left">
          <span class="sf-banner-icon">${icon}</span>
          <div class="sf-banner-copy">
            <div class="sf-banner-title">${escapeHtml(vm.title)}</div>
            <div class="sf-banner-sub" title="${escapeHtml(vm.subtitle)}">${escapeHtml(vm.subtitle)}</div>
          </div>
        </div>
        <div class="sf-banner-right">
          ${
            vm.elapsedText
              ? `<span class="sf-timer" ${vm.tone === 'deploying' ? 'data-live-timer="true"' : ''}>${escapeHtml(vm.elapsedText)}</span>`
              : ''
          }
          ${
            vm.showCancel
              ? `<button type="button" class="sf-stop-btn" title="Cancel deployment" aria-label="Cancel deployment" data-action="cancel-deploy">${ICONS.stop}</button>`
              : ''
          }
        </div>
      </div>
      ${progressBar}
      ${prodActions}
    </div>
  `
}

function renderOrgPopover(busy: boolean): string {
  if (!state || !orgMenuOpen) return ''
  const inheritRow =
    !state.targetOrg && state.mainRepoTargetOrg
      ? `<button type="button" class="sf-popover-item sf-popover-action" data-action="inherit-org">
           <span>Inherit ${escapeHtml(state.mainRepoTargetOrg)} from main repo</span>
         </button><div class="sf-popover-sep"></div>`
      : ''

  const orgRows =
    state.orgs.length > 0
      ? state.orgs
          .map((o) => {
            const badge = getOrgEnvBadge(o.target, o)
            const isCurrent = state?.targetOrg === o.target
            return `<button type="button" class="sf-popover-item ${isCurrent ? 'active' : ''}" data-select-org="${escapeHtml(o.target)}" ${busy ? 'disabled' : ''}>
              <span class="sf-popover-item-main">
                <span class="sf-popover-item-title">${escapeHtml(o.target)}</span>
                <span class="sf-popover-item-sub">${escapeHtml(o.username)}</span>
              </span>
              <span class="sf-env-badge ${badge.kind}">${badge.label}</span>
            </button>`
          })
          .join('')
      : `<div class="sf-popover-item" style="cursor:default;opacity:0.7">No authenticated orgs found</div>`

  return `
    <div class="sf-popover" role="listbox" aria-label="Target Salesforce orgs">
      ${inheritRow}
      ${orgRows}
      <div class="sf-popover-sep"></div>
      <button type="button" class="sf-popover-item sf-popover-action" data-action="refresh-orgs" ${busy || refreshingOrgs ? 'disabled' : ''}>
        <span>${refreshingOrgs ? 'Refreshing orgs…' : 'Refresh orgs'}</span>
        <span>${ICONS.refresh}</span>
      </button>
    </div>
  `
}

function renderFileList(files: MetadataChange[], selected: Set<string>, busy: boolean): string {
  if (files.length === 0) {
    return activeTab === 'working'
      ? `<div class="sf-empty">
           <div class="sf-empty-title">No uncommitted changes</div>
           <div class="sf-empty-desc">Edit metadata under force-app/ or switch to Branch to deploy committed files.</div>
         </div>`
      : `<div class="sf-empty">
           <div class="sf-empty-title">No branch metadata diffs</div>
           <div class="sf-empty-desc">${
             state?.branchBaseRef
               ? `No Salesforce commits ahead of ${escapeHtml(state.branchBaseRef)}.`
               : 'No base branch found to compare against.'
           }</div>
         </div>`
  }

  const allSelected = files.length > 0 && files.every((f) => selected.has(f.deployPath))
  const metaCaption =
    activeTab === 'branch' && state?.branchBaseRef
      ? `Compared with ${escapeHtml(state.branchBaseRef)}`
      : 'Uncommitted metadata'

  const rows = files
    .map((file, idx) => {
      const isSelected = selected.has(file.deployPath)
      const iconKind = resolveMetadataIconKind(file)
      const tooltip = `${file.deployPath} (${file.status})`
      const isMenuOpen = rowMenu?.file.deployPath === file.deployPath
      return `
        <li class="sf-file-row ${isSelected ? 'selected' : ''}" data-file-row="${idx}" title="${escapeHtml(tooltip)}">
          <input
            type="checkbox"
            class="sf-checkbox"
            data-file-check="${idx}"
            aria-label="Select ${escapeHtml(file.label)}"
            ${isSelected ? 'checked' : ''}
            ${busy ? 'disabled' : ''}
          />
          <span class="sf-file-icon ${iconKind}" aria-hidden="true">${metadataSvg(iconKind)}</span>
          <span class="sf-file-name">${escapeHtml(file.label)}</span>
          <button
            type="button"
            class="sf-icon-btn sf-more-btn"
            data-file-menu="${idx}"
            aria-label="Actions for ${escapeHtml(file.label)}"
            aria-expanded="${isMenuOpen ? 'true' : 'false'}"
            title="File actions"
          >${ICONS.more}</button>
        </li>
      `
    })
    .join('')

  return `
    <div class="sf-list-meta">
      <span>${metaCaption}</span>
      <button type="button" class="sf-link-btn" data-action="toggle-all" ${busy ? 'disabled' : ''}>
        ${allSelected ? 'Clear all' : 'Select all'}
      </button>
    </div>
    <ul class="sf-file-list">${rows}</ul>
  `
}

function renderCustomTab(busy: boolean): string {
  return `
    <div class="sf-custom-form">
      <div class="sf-field">
        <label for="sf-custom-path">Source path</label>
        <input
          id="sf-custom-path"
          class="sf-input"
          type="text"
          placeholder="force-app/main/default/classes/MyClass.cls"
          value="${escapeHtml(customPath)}"
          ${busy ? 'disabled' : ''}
        />
      </div>
      <div class="sf-field">
        <label for="sf-test-level">Apex test level</label>
        <select id="sf-test-level" class="sf-select" ${busy ? 'disabled' : ''}>
          <option value="default" ${customTestLevel === 'default' ? 'selected' : ''}>Org default</option>
          <option value="NoTestRun" ${customTestLevel === 'NoTestRun' ? 'selected' : ''}>NoTestRun</option>
          <option value="RunLocalTests" ${customTestLevel === 'RunLocalTests' ? 'selected' : ''}>RunLocalTests</option>
          <option value="RunAllTestsInOrg" ${customTestLevel === 'RunAllTestsInOrg' ? 'selected' : ''}>RunAllTestsInOrg</option>
        </select>
      </div>
      <div class="sf-field-hint">
        Enter any metadata file or folder path, then use Dry run or Deploy below.
      </div>
    </div>
  `
}

function renderLogDrawer(): string {
  if (!state) return ''
  const result = state.lastResult
  const copied = Date.now() < copyFeedbackUntil
  const issueCount = result ? result.failures.length + result.testFailures.length : 0

  let bodyHtml = ''
  if (logExpanded) {
    const failureButtons =
      result && result.failures.length > 0
        ? result.failures
            .map((f, idx) => {
              const loc = f.lineNumber ? `:${f.lineNumber}` : ''
              const canOpen = Boolean(f.workspacePath)
              return `<button type="button" class="sf-log-error-item" data-open-error="${idx}" ${canOpen ? '' : 'disabled'} title="${
                canOpen ? `Open ${escapeHtml(f.workspacePath!)}${loc}` : escapeHtml(f.fullName)
              }">
                <span class="sf-log-error-head">${escapeHtml(f.fullName)}${loc}</span>
                <span>${escapeHtml(f.problem)}</span>
              </button>`
            })
            .join('')
        : ''

    const testFailureBlocks =
      result && result.testFailures.length > 0
        ? result.testFailures
            .map(
              (tf) => `<div class="sf-log-error-item" style="cursor:default">
                <span class="sf-log-error-head">${escapeHtml(tf.className)}.${escapeHtml(tf.methodName)}</span>
                <span>${escapeHtml(tf.message)}</span>
              </div>`
            )
            .join('')
        : ''

    const logText = buildCopyableLog(result, state.activeJob)
    bodyHtml = `
      <div class="sf-log-body">
        ${failureButtons}
        ${testFailureBlocks}
        <pre class="sf-log-pre">${escapeHtml(logText)}</pre>
      </div>
    `
  }

  return `
    <section class="sf-log-drawer" aria-label="Deployment log">
      <div class="sf-log-header">
        <button type="button" class="sf-log-toggle" data-action="toggle-log" aria-expanded="${logExpanded ? 'true' : 'false'}">
          <span>${logExpanded ? ICONS.chevronDown : ICONS.chevronRight}</span>
          <span>Deployment log</span>
          ${
            issueCount > 0
              ? `<span class="sf-env-badge prod">${issueCount} error${issueCount === 1 ? '' : 's'}</span>`
              : ''
          }
        </button>
        <button type="button" class="sf-icon-btn" data-action="copy-log" title="${copied ? 'Copied' : 'Copy deployment log'}" aria-label="Copy deployment log">
          ${copied ? ICONS.checkSmall : ICONS.copy}
        </button>
      </div>
      ${bodyHtml}
    </section>
  `
}

function renderRowMenu(busy: boolean, canDeploy: boolean): string {
  if (!rowMenu) return ''
  const f = rowMenu.file
  return `
    <div class="sf-row-menu" role="menu" style="top:${rowMenu.top}px;right:${rowMenu.right}px;">
      <button type="button" class="sf-popover-item" role="menuitem" data-menu-action="deploy" ${busy || !canDeploy ? 'disabled' : ''}>
        <span>Deploy file</span>
      </button>
      <button type="button" class="sf-popover-item" role="menuitem" data-menu-action="dry-run" ${busy || !canDeploy ? 'disabled' : ''}>
        <span>Dry run file</span>
      </button>
      <div class="sf-popover-sep"></div>
      <button type="button" class="sf-popover-item" role="menuitem" data-menu-action="open">
        <span>Open in editor</span>
      </button>
      <button type="button" class="sf-popover-item" role="menuitem" data-menu-action="copy-path" title="${escapeHtml(f.deployPath)}">
        <span>Copy path</span>
      </button>
    </div>
  `
}

function render(): void {
  if (loading && !state) {
    app.innerHTML = `<div class="sf-empty" style="margin:auto">
      <span class="sf-banner-icon">${ICONS.spinner}</span>
      <div class="sf-empty-title">Loading Salesforce workspace…</div>
    </div>`
    return
  }

  if (!state || !state.workspace) {
    app.innerHTML = `<div class="sf-empty" style="margin:auto">
      <span class="sf-title-icon">${ICONS.cloud}</span>
      <div class="sf-empty-title">No workspace focused</div>
      <div class="sf-empty-desc">Focus a local Salesforce worktree or folder in Orca to select an org and deploy metadata.</div>
    </div>`
    return
  }

  if (!state.isSfdxProject) {
    app.innerHTML = `
      <header class="sf-header">
        <div class="sf-title-row">
          <div class="sf-title-left">
            <span class="sf-title-icon">${ICONS.cloud}</span>
            <h1 class="sf-title">Salesforce Deploy</h1>
          </div>
          <button type="button" class="sf-icon-btn" data-action="refresh" title="Refresh" aria-label="Refresh">${ICONS.refresh}</button>
        </div>
      </header>
      <div class="sf-empty" style="margin:auto">
        <div class="sf-empty-title">Not a Salesforce DX project</div>
        <div class="sf-empty-desc">No sfdx-project.json found in ${escapeHtml(state.workspace.name)}.</div>
      </div>
    `
    return
  }

  const busy = Boolean(state.activeJob)
  const canDeploy = Boolean(state.targetOrg)
  const orgMeta = findOrgMeta(state.orgs, state.targetOrg)
  const envBadge = getOrgEnvBadge(state.targetOrg, orgMeta)
  const files = activeTabFiles()
  const selected = activeTabSelection()
  const footerTargets = getTargetPathsForFooter()
  const deployCount = footerTargets.paths.length
  const actionsDisabled = busy || !canDeploy || deployCount === 0

  const footerLabel =
    activeTab === 'custom'
      ? deployCount > 0
        ? '1 custom path'
        : 'Enter path'
      : `${selected.size} of ${files.length} selected`

  const deployBtnLabel =
    activeTab === 'custom'
      ? 'Deploy'
      : deployCount > 0
        ? `Deploy ${deployCount}`
        : 'Deploy'

  const branchLabel = state.workspace.branch || state.workspace.name

  app.innerHTML = `
    <header class="sf-header">
      <div class="sf-title-row">
        <div class="sf-title-left">
          <span class="sf-title-icon">${ICONS.cloud}</span>
          <h1 class="sf-title">Salesforce Deploy</h1>
        </div>
        <button type="button" class="sf-icon-btn" data-action="refresh" title="Refresh workspace and files" aria-label="Refresh workspace" ${busy ? 'disabled' : ''}>
          ${ICONS.refresh}
        </button>
      </div>
      <div class="sf-branch-row" title="${escapeHtml(state.workspace.name + (state.workspace.branch ? ' · ' + state.workspace.branch : ''))}">
        <span>${ICONS.branch}</span>
        <span class="sf-branch-text">${escapeHtml(branchLabel)}</span>
      </div>
    </header>

    <section class="sf-controls">
      <div class="sf-org-wrap">
        <button
          type="button"
          class="sf-org-trigger"
          data-action="toggle-org-menu"
          aria-expanded="${orgMenuOpen ? 'true' : 'false'}"
          title="${escapeHtml(orgMeta ? `${orgMeta.target} (${orgMeta.username})` : state.targetOrg ?? 'Select target org')}"
          ${busy ? 'disabled' : ''}
        >
          <span class="sf-org-label">Target org</span>
          <span class="sf-org-right">
            <span class="sf-org-dot ${envBadge.kind}"></span>
            <span class="sf-org-name">${escapeHtml(state.targetOrg ?? 'None')}</span>
            <span class="sf-env-badge ${envBadge.kind}">${envBadge.label}</span>
            <span class="sf-chevron">${ICONS.chevronDown}</span>
          </span>
        </button>
        ${renderOrgPopover(busy)}
      </div>

      ${renderBanner()}
    </section>

    <nav class="sf-tabs" role="tablist" aria-label="Metadata source">
      <button type="button" role="tab" class="sf-tab ${activeTab === 'working' ? 'active' : ''}" aria-selected="${activeTab === 'working'}" data-tab="working">
        <span>Changed</span>
        <span class="sf-tab-count">${state.workingFiles.length}</span>
      </button>
      <button type="button" role="tab" class="sf-tab ${activeTab === 'branch' ? 'active' : ''}" aria-selected="${activeTab === 'branch'}" data-tab="branch">
        <span>Branch</span>
        <span class="sf-tab-count">${state.branchFiles.length}</span>
      </button>
      <button type="button" role="tab" class="sf-tab ${activeTab === 'custom' ? 'active' : ''}" aria-selected="${activeTab === 'custom'}" data-tab="custom">
        <span>Custom</span>
      </button>
    </nav>

    <main class="sf-main">
      ${activeTab === 'custom' ? renderCustomTab(busy) : renderFileList(files, selected, busy)}
    </main>

    ${renderLogDrawer()}

    <footer class="sf-footer">
      <span class="sf-footer-count" title="${escapeHtml(footerLabel)}">${escapeHtml(footerLabel)}</span>
      <div class="sf-footer-actions">
        <button type="button" class="sf-btn sf-btn-outline" data-action="dry-run-selected" ${actionsDisabled ? 'disabled' : ''}>
          Dry run
        </button>
        <button type="button" class="sf-btn sf-btn-primary" data-action="deploy-selected" ${actionsDisabled ? 'disabled' : ''}>
          ${deployBtnLabel}
        </button>
      </div>
    </footer>

    ${renderRowMenu(busy, canDeploy)}
  `

  bindDynamicInputs()
}

function bindDynamicInputs(): void {
  const customInput = document.getElementById('sf-custom-path') as HTMLInputElement | null
  if (customInput) {
    customInput.addEventListener('input', () => {
      customPath = customInput.value
      const footerCount = document.querySelector('.sf-footer-count')
      const dryBtn = document.querySelector('[data-action="dry-run-selected"]') as HTMLButtonElement | null
      const depBtn = document.querySelector('[data-action="deploy-selected"]') as HTMLButtonElement | null
      const enabled = Boolean(state?.targetOrg) && !state?.activeJob && customPath.trim().length > 0
      if (footerCount) footerCount.textContent = customPath.trim() ? '1 custom path' : 'Enter path'
      if (dryBtn) dryBtn.disabled = !enabled
      if (depBtn) depBtn.disabled = !enabled
    })
    customInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && customPath.trim() && state?.targetOrg && !state?.activeJob) {
        const { paths, testLevel } = getTargetPathsForFooter()
        void triggerDeploy(paths, true, { testLevel })
      }
    })
  }

  const levelSelect = document.getElementById('sf-test-level') as HTMLSelectElement | null
  if (levelSelect) {
    levelSelect.addEventListener('change', () => {
      customTestLevel = levelSelect.value as 'default' | TestLevel
    })
  }
}

function toggleFileSelection(index: number): void {
  const files = activeTabFiles()
  const file = files[index]
  if (!file || state?.activeJob) return
  const targetSet = activeTab === 'working' ? workingSelected : branchSelected
  if (activeTab === 'working') workingInteracted = true
  else branchInteracted = true

  if (targetSet.has(file.deployPath)) {
    targetSet.delete(file.deployPath)
  } else {
    targetSet.add(file.deployPath)
  }
  // When the user changes selection, clear the previous finished banner so "Ready to deploy N files" shows immediately.
  if (state?.lastResult && !state.activeJob) {
    dismissedResultJobId = state.lastResult.jobId
  }
  render()
}

app.addEventListener('click', (event) => {
  const target = event.target as HTMLElement | null
  if (!target) return

  // Three-dot menu trigger
  const menuBtn = target.closest('[data-file-menu]') as HTMLElement | null
  if (menuBtn) {
    event.stopPropagation()
    const idx = Number(menuBtn.dataset.fileMenu)
    const file = activeTabFiles()[idx]
    if (!file) return
    if (rowMenu?.file.deployPath === file.deployPath) {
      rowMenu = null
    } else {
      const rect = menuBtn.getBoundingClientRect()
      const menuHeight = 148
      const top =
        rect.bottom + 4 + menuHeight > window.innerHeight
          ? Math.max(8, rect.top - menuHeight - 4)
          : rect.bottom + 4
      rowMenu = {
        file,
        top,
        right: Math.max(8, window.innerWidth - rect.right)
      }
      orgMenuOpen = false
    }
    render()
    return
  }

  // Three-dot menu item click
  const menuActionEl = target.closest('[data-menu-action]') as HTMLElement | null
  if (menuActionEl && rowMenu) {
    event.stopPropagation()
    const file = rowMenu.file
    const action = menuActionEl.dataset.menuAction
    rowMenu = null
    render()
    if (action === 'deploy') void triggerDeploy([file.deployPath], false)
    else if (action === 'dry-run') void triggerDeploy([file.deployPath], true)
    else if (action === 'open') void handleOpenFile(file.path)
    else if (action === 'copy-path') void copyText(file.deployPath)
    return
  }

  // Org dropdown option click
  const selectOrgEl = target.closest('[data-select-org]') as HTMLElement | null
  if (selectOrgEl) {
    event.stopPropagation()
    const org = selectOrgEl.dataset.selectOrg
    if (org) void handleSelectOrg(org)
    return
  }

  // Clickable deployment error item -> open file in Orca editor
  const errorEl = target.closest('[data-open-error]') as HTMLElement | null
  if (errorEl && state?.lastResult) {
    const idx = Number(errorEl.dataset.openError)
    const issue = state.lastResult.failures[idx]
    if (issue?.workspacePath) {
      void handleOpenFile(issue.workspacePath)
    }
    return
  }

  // Tab switch
  const tabEl = target.closest('[data-tab]') as HTMLElement | null
  if (tabEl) {
    const nextTab = tabEl.dataset.tab as TabKey
    if (nextTab && nextTab !== activeTab) {
      activeTab = nextTab
      rowMenu = null
      orgMenuOpen = false
      render()
    }
    return
  }

  // Named button actions
  const actionEl = target.closest('[data-action]') as HTMLElement | null
  if (actionEl) {
    const action = actionEl.dataset.action
    if (action === 'refresh') {
      void fetchState(false)
      return
    }
    if (action === 'toggle-org-menu') {
      event.stopPropagation()
      orgMenuOpen = !orgMenuOpen
      rowMenu = null
      render()
      return
    }
    if (action === 'inherit-org') {
      event.stopPropagation()
      void handleInheritOrg()
      return
    }
    if (action === 'refresh-orgs') {
      event.stopPropagation()
      void handleRefreshOrgs()
      return
    }
    if (action === 'cancel-deploy') {
      void handleCancelDeploy()
      return
    }
    if (action === 'confirm-prod' && pendingProdConfirm) {
      void triggerDeploy(pendingProdConfirm.paths, false, {
        confirmProd: true,
        testLevel: pendingProdConfirm.testLevel
      })
      return
    }
    if (action === 'dismiss-prod') {
      pendingProdConfirm = null
      render()
      return
    }
    if (action === 'toggle-all') {
      const files = activeTabFiles()
      const sel = activeTab === 'working' ? workingSelected : branchSelected
      if (activeTab === 'working') workingInteracted = true
      else branchInteracted = true
      const allSelected = files.length > 0 && files.every((f) => sel.has(f.deployPath))
      sel.clear()
      if (!allSelected) {
        for (const f of files) sel.add(f.deployPath)
      }
      if (state?.lastResult && !state.activeJob) {
        dismissedResultJobId = state.lastResult.jobId
      }
      render()
      return
    }
    if (action === 'toggle-log') {
      logExpanded = !logExpanded
      render()
      return
    }
    if (action === 'copy-log') {
      if (state) {
        void copyText(buildCopyableLog(state.lastResult, state.activeJob)).then(() => {
          copyFeedbackUntil = Date.now() + 1500
          render()
          window.setTimeout(() => render(), 1550)
        })
      }
      return
    }
    if (action === 'deploy-selected') {
      const { paths, testLevel } = getTargetPathsForFooter()
      if (paths.length > 0) void triggerDeploy(paths, false, { testLevel })
      return
    }
    if (action === 'dry-run-selected') {
      const { paths, testLevel } = getTargetPathsForFooter()
      if (paths.length > 0) void triggerDeploy(paths, true, { testLevel })
      return
    }
  }

  // Checkbox click
  const checkEl = target.closest('[data-file-check]') as HTMLInputElement | null
  if (checkEl) {
    event.stopPropagation()
    toggleFileSelection(Number(checkEl.dataset.fileCheck))
    return
  }

  // Row body click toggles selection
  const rowEl = target.closest('[data-file-row]') as HTMLElement | null
  if (rowEl) {
    toggleFileSelection(Number(rowEl.dataset.fileRow))
    return
  }

  // Close open popovers on outside click
  if (orgMenuOpen || rowMenu) {
    orgMenuOpen = false
    rowMenu = null
    render()
  }
})

app.addEventListener('dblclick', (event) => {
  const target = event.target as HTMLElement | null
  const rowEl = target?.closest('[data-file-row]') as HTMLElement | null
  if (!rowEl) return
  const file = activeTabFiles()[Number(rowEl.dataset.fileRow)]
  if (file) void handleOpenFile(file.path)
})

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && (orgMenuOpen || rowMenu)) {
    orgMenuOpen = false
    rowMenu = null
    render()
  }
})

// Orca host event subscriptions
orca.plugin.on('sf.state.changed', (next) => {
  applyWorkspaceState(next)
})

orca.on('workspace.changed', () => {
  void fetchState(false)
})

orca.on('theme', () => {
  // Orca updates html.light / html.dark classes automatically before firing 'theme'.
  render()
})

render()
void fetchState(false)

import { assert, test } from 'orca/testing'
import {
  buildCopyableLog,
  deriveBannerState,
  formatElapsed,
  getOrgEnvBadge,
  reconcileSelection,
  resolveMetadataIconKind
} from './panel-state'
import type { WorkspaceState } from './types'

function sampleWorkspace(overrides: Partial<WorkspaceState> = {}): WorkspaceState {
  return {
    workspace: {
      id: 'ws-1',
      name: 'sfdc',
      path: '/tmp/sfdc',
      branch: 'fix/PROD-15760-prospect-utm-lock',
      kind: 'worktree'
    },
    isSfdxProject: true,
    packageDirs: ['force-app'],
    targetOrg: 'TDEV',
    mainRepoTargetOrg: 'TQA',
    orgs: [
      {
        target: 'TDEV',
        alias: 'TDEV',
        username: 'phani@teach.org.dev',
        orgId: '00D1',
        instanceUrl: 'https://teachorg--dev.sandbox.my.salesforce.com',
        category: 'sandbox',
        isSandbox: true,
        isScratch: false,
        isDevHub: false,
        isProductionLike: false,
        connectedStatus: 'Connected'
      }
    ],
    orgsLoadedAt: 1000,
    orgsError: null,
    workingFiles: [],
    branchFiles: [
      {
        path: 'force-app/main/default/classes/ContactBeforeUpdateHandler.cls',
        deployPath: 'force-app/main/default/classes/ContactBeforeUpdateHandler.cls',
        label: 'ContactBeforeUpdateHandler.cls',
        kind: 'classes',
        status: 'committed'
      }
    ],
    branchBaseRef: 'origin/dev',
    activeJob: null,
    lastResult: null,
    settings: {
      autoInheritOrg: true,
      requireProdConfirm: true,
      sfExecutable: 'sf'
    },
    ...overrides
  }
}

test('formatElapsed formats MM:SS accurately', () => {
  assert.equal(formatElapsed(0), '00:00')
  assert.equal(formatElapsed(72_000), '01:12')
  assert.equal(formatElapsed(84_900), '01:24')
})

test('resolveMetadataIconKind maps Salesforce metadata kinds to specific icon types', () => {
  assert.equal(
    resolveMetadataIconKind({ kind: 'classes', label: 'Demo.cls', path: 'force-app/classes/Demo.cls' }),
    'apex'
  )
  assert.equal(
    resolveMetadataIconKind({
      kind: 'triggers',
      label: 'ContactTrigger.trigger',
      path: 'force-app/triggers/ContactTrigger.trigger'
    }),
    'trigger'
  )
  assert.equal(
    resolveMetadataIconKind({ kind: 'lwc', label: 'lwc/card', path: 'force-app/lwc/card/card.js' }),
    'lwc'
  )
  assert.equal(
    resolveMetadataIconKind({
      kind: 'assignmentRules',
      label: 'Lead.assignmentRules',
      path: 'force-app/assignmentRules/Lead.assignmentRules-meta.xml'
    }),
    'xml'
  )
})

test('deriveBannerState covers Ready, Deploying (indeterminate & determinate), Success, Failure, and Warning', () => {
  const ready = deriveBannerState({
    state: sampleWorkspace(),
    selectedCount: 1,
    pendingProdConfirm: null,
    actionError: null,
    nowMs: 10_000,
    dismissedResultJobId: null
  })
  assert.equal(ready.tone, 'ready')
  assert.equal(ready.title, 'Ready to deploy')
  assert.equal(ready.subtitle, '1 file → TDEV')

  const deployingIndet = deriveBannerState({
    state: sampleWorkspace({
      activeJob: {
        jobId: 'j1',
        workspaceId: 'ws-1',
        targetOrg: 'TDEV',
        dryRun: false,
        paths: ['force-app/main/default/classes/ContactBeforeUpdateHandler.cls'],
        progress: null,
        startedAt: 10_000
      }
    }),
    selectedCount: 1,
    pendingProdConfirm: null,
    actionError: null,
    nowMs: 82_000,
    dismissedResultJobId: null
  })
  assert.equal(deployingIndet.tone, 'deploying')
  assert.equal(deployingIndet.elapsedText, '01:12')
  assert.equal(deployingIndet.progressPercent, null)
  assert.equal(deployingIndet.showCancel, true)

  const deployingDet = deriveBannerState({
    state: sampleWorkspace({
      activeJob: {
        jobId: 'j2',
        workspaceId: 'ws-1',
        targetOrg: 'TDEV',
        dryRun: false,
        paths: ['a.cls', 'b.cls'],
        progress: { deployed: 1, total: 2 },
        startedAt: 10_000
      }
    }),
    selectedCount: 2,
    pendingProdConfirm: null,
    actionError: null,
    nowMs: 25_000,
    dismissedResultJobId: null
  })
  assert.equal(deployingDet.progressPercent, 50)

  const succeeded = deriveBannerState({
    state: sampleWorkspace({
      lastResult: {
        jobId: 'j3',
        workspaceId: 'ws-1',
        targetOrg: 'TDEV',
        dryRun: false,
        paths: ['a.cls'],
        status: 'succeeded',
        deployId: '0Af1',
        deployUrl: null,
        deployedCount: 1,
        totalCount: 1,
        errorCount: 0,
        testErrorCount: 0,
        summary: 'Deployment succeeded to TDEV (1/1 components).',
        failures: [],
        testFailures: [],
        rawError: null,
        logLines: ['Deployment succeeded'],
        startedAt: 10_000,
        finishedAt: 94_000
      }
    }),
    selectedCount: 1,
    pendingProdConfirm: null,
    actionError: null,
    nowMs: 95_000,
    dismissedResultJobId: null
  })
  assert.equal(succeeded.tone, 'success')
  assert.equal(succeeded.title, 'Deployment successful')
  assert.equal(succeeded.elapsedText, '01:24')

  const failed = deriveBannerState({
    state: sampleWorkspace({
      lastResult: {
        jobId: 'j4',
        workspaceId: 'ws-1',
        targetOrg: 'TDEV',
        dryRun: false,
        paths: ['a.cls'],
        status: 'failed',
        deployId: '0Af2',
        deployUrl: null,
        deployedCount: 0,
        totalCount: 1,
        errorCount: 2,
        testErrorCount: 0,
        summary: 'Deployment failed on TDEV (2 component errors).',
        failures: [],
        testFailures: [],
        rawError: null,
        logLines: ['ERROR'],
        startedAt: 10_000,
        finishedAt: 22_000
      }
    }),
    selectedCount: 1,
    pendingProdConfirm: null,
    actionError: null,
    nowMs: 25_000,
    dismissedResultJobId: null
  })
  assert.equal(failed.tone, 'failure')
  assert.equal(failed.title, 'Deployment failed')

  const prodWarn = deriveBannerState({
    state: sampleWorkspace(),
    selectedCount: 1,
    pendingProdConfirm: { targetOrg: 'T-PROD', paths: ['a.cls'] },
    actionError: null,
    nowMs: 25_000,
    dismissedResultJobId: null
  })
  assert.equal(prodWarn.tone, 'warning')
  assert.equal(prodWarn.isProdConfirm, true)
})

test('reconcileSelection, getOrgEnvBadge, and buildCopyableLog work cleanly', () => {
  const files = sampleWorkspace().branchFiles
  const auto = reconcileSelection(new Set(), files, false)
  assert.equal(auto.size, 1)

  const cleared = reconcileSelection(new Set(), files, true)
  assert.equal(cleared.size, 0)

  assert.equal(getOrgEnvBadge(null, null).kind, 'unset')
  assert.equal(getOrgEnvBadge('TDEV', sampleWorkspace().orgs[0]).kind, 'sandbox')

  const log = buildCopyableLog(null, null)
  assert.ok(log.includes('No deployments'))
})

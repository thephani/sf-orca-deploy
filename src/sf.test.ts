import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, test } from 'orca/testing'
import {
  buildDeployArgs,
  findSfdxProject,
  parseCliJson,
  parseDeployOutput,
  parseGitStatusPorcelain,
  readTargetOrgFromConfig,
  writeTargetOrgToConfig
} from './sf'

test('parseCliJson extracts JSON even when sf CLI prints an update warning', () => {
  const raw = [
    ' ›   Warning: @salesforce/cli update available from 2.71.6 to 2.160.6.',
    '{"status": 0, "result": {"id": "0Af123"}}'
  ].join('\n')
  const parsed = parseCliJson(raw)
  assert.equal(parsed?.status, 0)
  assert.equal((parsed?.result as { id: string }).id, '0Af123')
})

test('parseGitStatusPorcelain collapses meta-xml pairs and LWC bundles while preserving XML-only metadata', () => {
  const porcelain = [
    ' M force-app/main/default/classes/AccountService.cls',
    ' M force-app/main/default/classes/AccountService.cls-meta.xml',
    ' M force-app/main/default/assignmentRules/Lead.assignmentRules-meta.xml',
    '?? force-app/main/default/lwc/orderCard/orderCard.js',
    '?? force-app/main/default/lwc/orderCard/orderCard.html',
    '?? force-app/main/default/lwc/orderCard/__tests__/orderCard.test.js',
    ' D force-app/main/default/classes/DeletedClass.cls',
    ' M README.md'
  ].join('\n')

  const changes = parseGitStatusPorcelain(porcelain, ['force-app'])
  assert.equal(changes.length, 3)
  assert.equal(
    changes[0].deployPath,
    'force-app/main/default/assignmentRules/Lead.assignmentRules-meta.xml'
  )
  assert.equal(changes[0].label, 'Lead.assignmentRules')
  assert.equal(changes[1].deployPath, 'force-app/main/default/classes/AccountService.cls')
  assert.equal(changes[1].label, 'AccountService.cls')
  assert.equal(changes[1].kind, 'classes')
  assert.equal(changes[2].deployPath, 'force-app/main/default/lwc/orderCard')
  assert.equal(changes[2].label, 'lwc/orderCard')
  assert.equal(changes[2].kind, 'lwc')
})

test('buildDeployArgs constructs targeted sf project deploy start arguments', () => {
  const args = buildDeployArgs({
    targetOrg: 'TQA',
    paths: ['force-app/main/default/classes/A.cls', 'force-app/main/default/lwc/card'],
    dryRun: true,
    testLevel: 'RunLocalTests'
  })
  assert.deepEqual(args, [
    'project',
    'deploy',
    'start',
    '--json',
    '--target-org',
    'TQA',
    '--source-dir',
    'force-app/main/default/classes/A.cls',
    '--source-dir',
    'force-app/main/default/lwc/card',
    '--dry-run',
    '--test-level',
    'RunLocalTests'
  ])
})

test('parseDeployOutput parses component failures and test failures', () => {
  const result = parseDeployOutput(
    {
      jobId: 'job-1',
      workspaceId: 'ws-1',
      workspacePath: '/tmp/repo',
      targetOrg: 'TQA',
      paths: ['force-app/main/default/classes/Bad.cls'],
      dryRun: true
    },
    {
      exitCode: 1,
      cancelled: false,
      stderr: '',
      stdout: JSON.stringify({
        status: 1,
        result: {
          id: '0Af0000001',
          success: false,
          numberComponentsDeployed: 0,
          numberComponentsTotal: 1,
          numberComponentErrors: 1,
          numberTestErrors: 1,
          details: {
            componentFailures: {
              fullName: 'Bad',
              componentType: 'ApexClass',
              problem: 'Variable does not exist: foo',
              lineNumber: 14,
              columnNumber: 5
            },
            runTestResult: {
              failures: [
                {
                  name: 'BadTest',
                  methodName: 'testRun',
                  message: 'System.AssertException'
                }
              ]
            }
          }
        }
      })
    },
    1000,
    2500
  )

  assert.equal(result.status, 'failed')
  assert.equal(result.failures.length, 1)
  assert.equal(result.failures[0].fullName, 'Bad')
  assert.equal(result.failures[0].lineNumber, 14)
  assert.equal(result.testFailures.length, 1)
  assert.equal(result.testFailures[0].methodName, 'testRun')
})

test('read/write target-org and findSfdxProject work on a temporary workspace', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sf-deploy-test-'))
  try {
    assert.equal(findSfdxProject(dir).isSfdx, false)
    writeFileSync(
      path.join(dir, 'sfdx-project.json'),
      JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }] }),
      'utf8'
    )
    const proj = findSfdxProject(dir)
    assert.equal(proj.isSfdx, true)
    assert.deepEqual(proj.packageDirs, ['force-app'])

    assert.equal(readTargetOrgFromConfig(dir), null)
    writeTargetOrgToConfig(dir, 'TQA')
    assert.equal(readTargetOrgFromConfig(dir), 'TQA')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

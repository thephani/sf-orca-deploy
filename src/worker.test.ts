import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

function createTempSfdxDir(targetOrg?: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sf-deploy-worker-'))
  writeFileSync(
    path.join(dir, 'sfdx-project.json'),
    JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }] }),
    'utf8'
  )
  if (targetOrg) {
    const sfDir = path.join(dir, '.sf')
    mkdirSync(sfDir, { recursive: true })
    writeFileSync(path.join(sfDir, 'config.json'), JSON.stringify({ 'target-org': targetOrg }), 'utf8')
  }
  return dir
}

test('resolves workspace state, enforces prod guard, and sets target org', async () => {
  const worktreeDir = createTempSfdxDir('ProdOrg')
  try {
    main.setCommandRunnerForTests(async (cmd, args) => {
      if (cmd === 'git' && args[0] === 'status') {
        return {
          stdout: ' M force-app/main/default/classes/Demo.cls\n',
          stderr: '',
          exitCode: 0,
          cancelled: false
        }
      }
      if (cmd === 'git' && args[0] === 'rev-parse') {
        return { stdout: '', stderr: '', exitCode: 1, cancelled: false }
      }
      if (cmd === 'sf' && args[0] === 'org' && args[1] === 'list') {
        return {
          stdout: JSON.stringify({
            status: 0,
            result: {
              sandboxes: [
                {
                  alias: 'TQA',
                  username: 'dev@example.com.tqa',
                  isSandbox: true,
                  isScratch: false,
                  connectedStatus: 'Connected'
                }
              ],
              other: [
                {
                  alias: 'ProdOrg',
                  username: 'admin@example.com',
                  isSandbox: false,
                  isScratch: false,
                  connectedStatus: 'Connected'
                }
              ]
            }
          }),
          stderr: '',
          exitCode: 0,
          cancelled: false
        }
      }
      if (cmd === 'sf' && args[0] === 'project' && args[1] === 'deploy') {
        return {
          stdout: JSON.stringify({
            status: 0,
            result: {
              id: '0Af999',
              success: true,
              numberComponentsDeployed: 1,
              numberComponentsTotal: 1,
              numberComponentErrors: 0,
              numberTestErrors: 0
            }
          }),
          stderr: '',
          exitCode: 0,
          cancelled: false
        }
      }
      return { stdout: '', stderr: '', exitCode: 0, cancelled: false }
    })

    const host = mockHost({
      results: {
        'workspace.readContext': {
          workspaceId: 'ws-1',
          branch: 'feat/test',
          displayName: 'orca-sfdx',
          terminals: []
        },
        'workspace.list': {
          workspaces: [
            {
              id: 'ws-1',
              kind: 'worktree',
              name: 'orca-sfdx',
              path: worktreeDir,
              branch: 'feat/test',
              hostId: 'local'
            }
          ],
          truncated: false
        }
      }
    })

    const worker = await mountWorker(main, { host })
    const state = await worker.request('sf.workspace.state', { refreshOrgs: true })
    assert.equal(state.isSfdxProject, true)
    assert.equal(state.targetOrg, 'ProdOrg')
    assert.equal(state.orgs.length, 2)
    assert.equal(state.workingFiles.length, 1)

    // Real deploy to non-sandbox requires explicit confirmation.
    const blocked = await worker.request('sf.deploy.start', {
      paths: ['force-app/main/default/classes/Demo.cls'],
      dryRun: false
    })
    assert.equal(blocked.started, false)
    assert.equal(blocked.needsProdConfirm, true)

    // Switch to sandbox org and start deploy cleanly.
    const switched = await worker.request('sf.org.set', { targetOrg: 'TQA' })
    assert.equal(switched.targetOrg, 'TQA')

    const started = await worker.request('sf.deploy.start', {
      paths: ['force-app/main/default/classes/Demo.cls'],
      dryRun: true
    })
    assert.equal(started.started, true)
    assert.equal(started.targetOrg, 'TQA')

    // Wait briefly for the async mock deploy promise to settle.
    await new Promise((r) => setTimeout(r, 30))
    const after = await worker.request('sf.workspace.state')
    assert.equal(after.lastResult?.status, 'succeeded')
    assert.equal(after.lastResult?.targetOrg, 'TQA')
    assert.deepEqual(worker.refusals, [])

    await worker.deactivate()
  } finally {
    rmSync(worktreeDir, { recursive: true, force: true })
  }
})

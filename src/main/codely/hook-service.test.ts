import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localDiskSftp } from '../agent-hooks/installation/remote/local-disk-sftp.test-fixture'
import { codelyHookService } from './hook-service'

describe.skipIf(process.platform === 'win32')('remote Codely hook install', () => {
  let home = ''
  let settingsPath = ''
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'codely-remote-hooks-'))
    mkdirSync(join(home, '.codely-cli'))
    settingsPath = join(home, '.codely-cli', 'settings.json')
  })
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('re-merges onto a settings save that lands while Orca installs its hooks', async () => {
    writeFileSync(settingsPath, JSON.stringify({ theme: 'Default' }))
    let saved = false
    const racingSftp = localDiskSftp({
      onBeforeWrite: (path) => {
        // The user's save lands right before Orca publishes its staged settings file.
        if (!saved && path.startsWith(join(home, '.codely-cli', '.'))) {
          saved = true
          writeFileSync(settingsPath, JSON.stringify({ theme: 'Dark', mcpServers: { a: {} } }))
        }
      }
    })

    expect(await codelyHookService.installRemote(racingSftp, home)).toMatchObject({
      state: 'installed'
    })
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8'))
    expect(settings).toMatchObject({ theme: 'Dark', mcpServers: { a: {} } })
    expect(Object.keys(settings.hooks).sort()).toEqual([
      'AfterAgent',
      'AfterTool',
      'BeforeAgent',
      'BeforeTool',
      'environmentSanitization'
    ])
    expect(settings.hooks.environmentSanitization.allowedEnvironmentVariables).toEqual(
      expect.arrayContaining([
        'ORCA_PANE_KEY',
        'ORCA_AGENT_HOOK_PORT',
        'ORCA_AGENT_HOOK_TOKEN',
        'ORCA_AGENT_LAUNCH_TOKEN'
      ])
    )
  })
})

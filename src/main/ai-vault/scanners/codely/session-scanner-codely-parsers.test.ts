import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AI_VAULT_SCOPE_CWD_SOURCES } from '../../scope/session-scope-cwd'
import { parseCodelyJsonlSessionLines } from './session-scanner-codely-parsers'

const lines = [
  {
    t: 'header',
    v: 1,
    seq: 0,
    durableSessionId: 's1',
    projectHash: 'hash',
    startedAt: '2026-12-04T22:41:48.989Z',
    instanceId: 'i'
  },
  {
    t: 'put',
    seq: 1,
    msg: {
      id: 'ctx',
      timestamp: '2026-12-04T22:41:48.989Z',
      type: 'user',
      content:
        "[agent-auto] This is the Codely CLI. We are setting up the context for our chat.\nI'm currently working in the following directories:\n  - /work/repo\n  - /work/other",
      attachmentMeta: { type: 'session_snapshot', isMeta: true, snapshotRole: 'startup_qa' }
    }
  },
  {
    t: 'put',
    seq: 2,
    msg: {
      id: 'a',
      timestamp: '2026-12-04T22:41:53.037Z',
      type: 'user',
      content: 'fix the build'
    }
  },
  // Codely rewrites a reply under its id as its tool calls progress.
  {
    t: 'put',
    seq: 3,
    msg: {
      id: 'b',
      timestamp: '2026-12-04T22:41:53.109Z',
      type: 'gemini',
      content: '',
      model: 'codely-minimax-m4',
      tokens: { total: 9 }
    }
  },
  {
    t: 'put',
    seq: 4,
    msg: {
      id: 'b',
      timestamp: '2026-12-04T22:41:54.109Z',
      type: 'gemini',
      content: 'Done.',
      model: 'codely-minimax-m4',
      tokens: { total: 15 }
    }
  },
  {
    t: 'ckpt',
    seq: 5,
    msgCount: 4,
    lastUpdated: '2026-12-04T22:41:54.109Z',
    title: 'Build fix'
  }
].map((line) => JSON.stringify(line))

describe('Codely JSONL sessions', () => {
  it("reads the workspace from Codely's meta snapshot and counts each message once", async () => {
    const session = await parseCodelyJsonlSessionLines({
      file: {
        path: '/h/.codely-cli/tmp/hash/chats/s1.gen3.jsonl',
        mtimeMs: 1,
        modifiedAt: '2026-12-04T22:41:53.109Z'
      },
      lines,
      platform: 'darwin'
    })
    expect(session).toMatchObject({
      cwd: '/work/repo',
      title: 'Build fix',
      messageCount: 2,
      totalTokens: 15,
      model: 'codely-minimax-m4'
    })
    expect(session?.previewMessages.map((message) => message.text)).toEqual([
      'fix the build',
      'Done.'
    ])
  })

  it('places a session in its workspace from the opening records alone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'codely-scope-'))
    try {
      const path = join(dir, 's1.gen3.jsonl')
      await writeFile(path, `${lines.join('\n')}\n`)
      const source = AI_VAULT_SCOPE_CWD_SOURCES.codely
      expect(source.kind).toBe('read')
      const read =
        source.kind === 'read'
          ? await source.readCwd({
              agent: 'codely',
              file: { path, mtimeMs: 1, modifiedAt: '2026-12-04T22:41:53.109Z' },
              codexHome: null
            })
          : null
      expect(read).toEqual({ cwd: '/work/repo' })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})

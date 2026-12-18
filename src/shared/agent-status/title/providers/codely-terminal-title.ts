import { titleHasAgentName } from '../agent-name-token-match'

// Codely sets its window title to `Codely`, `Codely - <project>`, with `✅` after a completed
// turn and `⏸️` while waiting for tool confirmation (CLI_TITLE overrides the base text).
export const CODELY_DONE_PREFIX = '\u2705' // ✅
export const CODELY_WAITING_PREFIX = '\u23f8\ufe0f' // ⏸️

const CODELY_FRAME_RE = /^(?:\u2705\s*|\u23f8\ufe0f?\s*)?codely(?:\s+-\s+.*)?$/i

export function isCodelyTerminalTitle(title: string | null | undefined): boolean {
  if (!title) {
    return false
  }
  return title.split(' | ').some((segment) => CODELY_FRAME_RE.test(segment.trim()))
}

export function codelyTitleStatus(title: string): 'idle' | 'permission' | null {
  if (!isCodelyTerminalTitle(title)) {
    return null
  }
  const trimmed = title.trimStart()
  if (trimmed.startsWith('\u23f8')) {
    return 'permission'
  }
  if (trimmed.startsWith(CODELY_DONE_PREFIX)) {
    return 'idle'
  }
  return null
}

export function codelyTitleHasName(title: string): boolean {
  return titleHasAgentName(title, 'codely')
}

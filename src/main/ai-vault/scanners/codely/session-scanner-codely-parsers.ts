import { createInterface } from 'node:readline'
import { openTranscriptReadStream } from '../../../native-chat/transcript-filesystem/wsl-transcript-fs-access'
import type { AiVaultSession } from '../../../../shared/ai-vault/contracts/ai-vault-types'
import type {
  FileWithMtime,
  ResumableParseFinalizeOptions,
  ResumableSessionParseState,
  SessionAccumulator
} from '../../session-scanner-types'
import type { TranscriptMessageSink } from '../../transcripts/session-transcript-consumers'
import { remoteSessionContentLines } from '../../transcripts/remote-session-content-lines'
import {
  accumulatorFoldResumeState,
  cloneSessionAccumulator,
  createAccumulator,
  sessionIdFromFileName,
  updateTimeline
} from '../../parsing/session-scanner-accumulator'
import { addSessionContent } from '../../parsing/session-scanner-messages'
import { asRecord } from '../../parsing/session-record-fields'
import { extractString } from '../../../../shared/text/trimmed-string'
import { ownRetainedString } from '../../../../shared/text/own-retained-string'
import { parseJsonObject } from '../../parsing/session-json-object'
import { extractContentText } from '../../parsing/session-scanner-text-normalization'
import { tokenTotal } from '../../parsing/session-scanner-token-values'

/** What was counted for the latest put record: Codely rewrites the streaming message under its id. */
type CodelyLatestMessage = { id: string; tokens: number; hasText: boolean } | null

const CODELY_UUID_NAME_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.gen3)?\.jsonl$/i

function codelySessionIdFromPath(filePath: string): string {
  const name = filePath.split(/[\\/]/).pop() ?? ''
  const match = CODELY_UUID_NAME_RE.exec(name)
  return match?.[1] ?? sessionIdFromFileName(filePath)
}

function codelyRawContentText(content: unknown): string | null {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return null
  }
  const parts: string[] = []
  for (const part of content) {
    const text = extractString(asRecord(part)?.text)
    if (text) {
      parts.push(text)
    }
  }
  return parts.length > 0 ? parts.join('\n') : null
}

/** Codely gen3 messages carry a meta session snapshot naming the workspace folder in its opening context. */
export function codelySessionContext(
  record: Record<string, unknown>
): { cwd: string | null } | null {
  const text = codelyRawContentText(record.content)
  if (!text) {
    return null
  }
  if (!text.includes('This is the Codely CLI') && !text.includes('following directories:')) {
    return null
  }
  const dir =
    /following directories:\s*\n\s*-\s*(.+)/.exec(text)?.[1]?.trim() ??
    /\nScope:\s*([^\n]+)/.exec(text)?.[1]?.trim() ??
    null
  return { cwd: dir }
}

function consumeCodelyMessage(
  accumulator: SessionAccumulator,
  record: Record<string, unknown>
): void {
  updateTimeline(accumulator, extractString(record.timestamp))
  if (record.type === 'user') {
    accumulator.messageCount++
    accumulator.title ??= extractContentText(record.content)
    addSessionContent(accumulator, 'user', record.content, record.timestamp)
    return
  }
  if (record.type === 'gemini') {
    accumulator.messageCount++
    addSessionContent(accumulator, 'assistant', record.content, record.timestamp)
    const model = extractString(record.model)
    if (model && model !== accumulator.model) {
      accumulator.model = ownRetainedString(model)
    }
    accumulator.totalTokens += tokenTotal(record.tokens)
  }
}

function consumeCodelyJournalLine(
  accumulator: SessionAccumulator,
  line: string,
  latest: { current: CodelyLatestMessage }
): void {
  const record = parseJsonObject(line)
  if (!record) {
    return
  }
  const kind = extractString(record.t)
  if (kind === 'header') {
    const sessionId = extractString(record.durableSessionId)
    if (sessionId) {
      accumulator.sessionId = sessionId
    }
    updateTimeline(accumulator, extractString(record.startedAt))
    return
  }
  if (kind === 'ckpt') {
    updateTimeline(accumulator, extractString(record.lastUpdated))
    const title = extractString(record.title)
    if (title) {
      accumulator.title = title
    }
    return
  }
  if (kind === 'session') {
    const patch = asRecord(record.patch)
    if (patch) {
      const sessionId = extractString(patch.sessionId)
      if (sessionId) {
        accumulator.sessionId = sessionId
      }
      updateTimeline(accumulator, extractString(patch.startTime))
      updateTimeline(accumulator, extractString(patch.lastUpdated))
    }
    return
  }
  if (kind !== 'put') {
    return
  }
  const message = asRecord(record.msg)
  if (!message) {
    return
  }
  const type = extractString(message.type)
  const attachment = asRecord(message.attachmentMeta)
  const context = type === 'user' ? codelySessionContext(message) : null
  if (context) {
    if (context.cwd) {
      accumulator.cwd ??= ownRetainedString(context.cwd)
    }
    return
  }
  if (attachment?.isMeta === true) {
    return
  }
  const id = extractString(message.id)
  const timestamp = extractString(message.timestamp)
  updateTimeline(accumulator, timestamp)
  const hasText = extractContentText(message.content) !== null
  const tokens = type === 'gemini' ? tokenTotal(message.tokens) : 0
  const earlier = id !== null && latest.current?.id === id ? latest.current : null
  if (id !== null && earlier) {
    accumulator.totalTokens += tokens - earlier.tokens
    if (hasText && !earlier.hasText) {
      addSessionContent(
        accumulator,
        type === 'user' ? 'user' : 'assistant',
        message.content,
        timestamp
      )
    }
    latest.current = { id, tokens, hasText: earlier.hasText || hasText }
    return
  }
  consumeCodelyMessage(accumulator, message)
  if (id !== null) {
    latest.current = { id, tokens, hasText }
  }
}

function codelyJsonlFold(
  accumulator: SessionAccumulator,
  latest: CodelyLatestMessage
): ResumableSessionParseState {
  const state = { current: latest }
  return {
    ...accumulatorFoldResumeState(accumulator, (fold, line) =>
      consumeCodelyJournalLine(fold, line, state)
    ),
    clone: () => codelyJsonlFold(cloneSessionAccumulator(accumulator), state.current)
  }
}

export function createCodelyJsonlSessionResumeState(
  file: FileWithMtime,
  messages?: TranscriptMessageSink
): ResumableSessionParseState {
  return codelyJsonlFold(
    createAccumulator({
      agent: 'codely',
      file,
      sessionId: codelySessionIdFromPath(file.path),
      messages
    }),
    null
  )
}

export async function parseCodelyJsonlSessionLines(args: {
  file: FileWithMtime
  lines: AsyncIterable<string> | Iterable<string>
  platform: NodeJS.Platform
  options?: ResumableParseFinalizeOptions
  messages?: TranscriptMessageSink
}): Promise<AiVaultSession | null> {
  const state = createCodelyJsonlSessionResumeState(args.file, args.messages)
  for await (const line of args.lines) {
    state.consumeLine(line)
  }
  return state.finalize(args.platform, args.options)
}

export async function parseCodelyJsonlSessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform,
  messages?: TranscriptMessageSink
): Promise<AiVaultSession | null> {
  const lines = createInterface({
    input: openTranscriptReadStream(file.path, { encoding: 'utf-8' }, 'scan'),
    crlfDelay: Infinity
  })
  return parseCodelyJsonlSessionLines({ file, lines, platform, messages })
}

export async function parseCodelySessionFile(
  file: FileWithMtime,
  platform: NodeJS.Platform = process.platform,
  messages?: TranscriptMessageSink,
  signal?: AbortSignal
): Promise<AiVaultSession | null> {
  signal?.throwIfAborted()
  if (!file.path.toLowerCase().endsWith('.jsonl')) {
    return null
  }
  return parseCodelyJsonlSessionFile(file, platform, messages)
}

export async function parseCodelySessionContent(
  file: FileWithMtime,
  content: string,
  platform: NodeJS.Platform = process.platform,
  options: ResumableParseFinalizeOptions = {},
  signal?: AbortSignal
): Promise<AiVaultSession | null> {
  if (!file.path.toLowerCase().endsWith('.jsonl')) {
    return null
  }
  return parseCodelyJsonlSessionLines({
    file,
    lines: remoteSessionContentLines(content, signal),
    platform,
    options
  })
}

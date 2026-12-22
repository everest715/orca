import {
  buildManagedCommandHook,
  MANAGED_HOOK_TIMEOUT_MILLISECONDS,
  type HookDefinition,
  type HooksConfig
} from '../agent-hooks/installation/configuration/hook-config-schema'
import {
  createManagedCommandMatcher,
  removeManagedCommands
} from '../agent-hooks/installation/commands/managed-hook-command-matching'

// Codely is a Gemini CLI fork: same hooks config schema and BeforeTool/AfterTool/BeforeAgent/AfterAgent events.
export const CODELY_EVENTS = ['BeforeAgent', 'AfterAgent', 'AfterTool', 'BeforeTool'] as const

// Codely redacts secret-looking names such as ORCA_PANE_KEY and ORCA_AGENT_HOOK_TOKEN before running
// command hooks, so its settings must allow the Orca hook contract or every event exits at the guard.
const CODELY_HOOK_ENV_ALLOWLIST = [
  'ORCA_PANE_KEY',
  'ORCA_TAB_ID',
  'ORCA_WORKTREE_ID',
  'ORCA_AGENT_HOOK_PORT',
  'ORCA_AGENT_HOOK_TOKEN',
  'ORCA_AGENT_HOOK_ENV',
  'ORCA_AGENT_HOOK_VERSION',
  'ORCA_AGENT_HOOK_ENDPOINT',
  'ORCA_AGENT_HOOK_CURL_CONFIG',
  'ORCA_AGENT_LAUNCH_TOKEN'
] as const

function withCodelyHookEnvAllowlist(hooks: Record<string, unknown>): Record<string, unknown> {
  const current = hooks.environmentSanitization
  const sanitization =
    current && typeof current === 'object' && !Array.isArray(current)
      ? (current as Record<string, unknown>)
      : {}
  const existing = sanitization.allowedEnvironmentVariables
  const allowed = Array.isArray(existing)
    ? existing.filter((name): name is string => typeof name === 'string')
    : []
  const present = new Set(allowed.map((name) => name.toUpperCase()))
  return {
    ...hooks,
    environmentSanitization: {
      ...sanitization,
      allowedEnvironmentVariables: [
        ...allowed,
        ...CODELY_HOOK_ENV_ALLOWLIST.filter((name) => !present.has(name))
      ]
    }
  }
}

/** Orca's Codely hooks replace any it wrote earlier; the user's own hooks stay. */
export function withManagedCodelyHooks(
  config: HooksConfig,
  command: string,
  scriptFileName: string
): Record<string, unknown> {
  // Match filenames so moved scripts replace stale registrations rather than duplicating them.
  const isManagedCommand = createManagedCommandMatcher(scriptFileName)
  const nextHooks: Record<string, unknown> = { ...config.hooks }
  const managedEvents = new Set<string>(CODELY_EVENTS)

  for (const [eventName, definitions] of Object.entries(nextHooks)) {
    if (managedEvents.has(eventName)) {
      continue
    }
    if (!Array.isArray(definitions)) {
      continue
    }
    const cleaned = removeManagedCommands(definitions, isManagedCommand)
    if (cleaned.length === 0) {
      delete nextHooks[eventName]
    } else {
      nextHooks[eventName] = cleaned
    }
  }

  for (const eventName of CODELY_EVENTS) {
    const current = Array.isArray(nextHooks[eventName])
      ? (nextHooks[eventName] as HookDefinition[])
      : []
    const cleaned = removeManagedCommands(current, isManagedCommand)
    const definition: HookDefinition = {
      // Codely hook timeouts use milliseconds.
      hooks: [buildManagedCommandHook(command, MANAGED_HOOK_TIMEOUT_MILLISECONDS)]
    }
    nextHooks[eventName] = [...cleaned, definition]
  }
  return withCodelyHookEnvAllowlist(nextHooks)
}

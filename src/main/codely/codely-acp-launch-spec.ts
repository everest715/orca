import { join } from 'node:path'
import type { AcpLaunchSpec } from '../acp/launch/acp-launch-contract'
import { GEMINI_ACP_DIALECT } from '../acp/acp-dialects/gemini-dialect'
import { directoryAccountBinding } from '../acp/launch/acp-account-binding'
import { deliverCodelyInstructions } from '../acp/launch/acp-instructions'
import { agentSessionSetupFor } from '../../shared/agent-session/lifecycle/launch/agent-session-setup-commands'
import {
  resumeInvocationFromOptions,
  type StructuredAgentSessionHistory
} from '../native-chat/conversation-adoption/structured-agent-cli-conversations'

// Codely resumes terminal sessions by --resume-session; ACP keeps its own session store.
const CODELY_SESSION_HISTORY: StructuredAgentSessionHistory = {
  rowAgents: ['codely'],
  rowSessionId: (link) => link.handle.nativeId,
  parseResumeArgs: (args) =>
    resumeInvocationFromOptions(args, {
      targetless: [],
      markers: ['--resume-session', '--resumeSession']
    })
}

export const CODELY_LAUNCH_SPEC: AcpLaunchSpec = {
  agent: 'codely',
  command: 'codely',
  // --approval-mode default overrides any saved defaultApprovalMode, so full access stays on Orca's answers.
  args: () => ['--experimental-acp', '--approval-mode', 'default'],
  // Signed out, Codely would otherwise open a browser on the chat host and wait for its sign-in.
  env: { NO_BROWSER: 'true' },
  dialect: GEMINI_ACP_DIALECT,
  loginCommand: agentSessionSetupFor('codely')?.loginCommand ?? [],
  // A home root: Codely keeps its state in `.codely-cli` under it.
  account: directoryAccountBinding('CODELY_CLI_HOME', (homePath) => join(homePath, '.codely-cli')),
  installDirectories: () => [],
  // Codely lists its models only inside an authenticated session.
  modelDiscovery: {
    kind: 'unavailable',
    reason: 'Codely lists its models only inside an authenticated ACP session'
  },
  instructions: deliverCodelyInstructions,
  instructionsInWorkspace: true,
  transcriptImport: null,
  sessionHistory: CODELY_SESSION_HISTORY,
  // No session/delete in Codely's ACP: a naming task's session would stay in the user's history.
  keepsEverySession: true
}

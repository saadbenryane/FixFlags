import { AgentPrompt } from '@/components/ui/AgentPrompt'
import { AI_CONNECTION_COPY } from '@/lib/marketing/copy/ai-connection'

export function AgentConnectionPrompt() {
  return <AgentPrompt prompt={AI_CONNECTION_COPY.prompt} />
}

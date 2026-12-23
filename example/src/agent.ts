import { createClient } from './providers/client.ts'
import { tools } from './tools.ts'
import type { Message, AgentConfig } from './types.ts'

const DEFAULT_MODEL = 'gpt-4o-mini'

export class Agent {
  private history: Message[] = []
  private client: ReturnType<typeof createClient>

  constructor(config: AgentConfig) {
    this.client = createClient({
      model: config.model ?? DEFAULT_MODEL,
      apiKey: config.apiKey,
    })
  }

  async run(prompt: string): Promise<string> {
    this.history.push({ role: 'user', content: prompt })

    const response = await this.client.complete({
      messages: this.history,
      tools,
    })

    this.history.push(response)
    return response.content
  }

  reset() {
    this.history = []
  }
}

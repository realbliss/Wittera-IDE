import type { AgentConfig, Message } from '../types.ts'
import type { tools } from '../tools.ts'

export function createClient(config: AgentConfig) {
  return {
    async complete(input: { messages: Message[], tools: typeof tools }): Promise<Message> {
      // Без ключа пример работает локально.
      if (!config.apiKey) {
        const text = input.messages.at(-1)?.content || ''
        const content = /время|час/i.test(text) ? input.tools.time() : input.tools.greet()
        return { role: 'assistant', content }
      }
      const result = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + config.apiKey,
        },
        body: JSON.stringify({ model: config.model, messages: input.messages }),
      })
      if (!result.ok) throw new Error('HTTP ' + result.status)
      return (await result.json()).choices[0].message
    },
  }
}

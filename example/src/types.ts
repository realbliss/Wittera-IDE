export interface AgentConfig {
  model?: string
  apiKey?: string
}

export interface Message {
  role: 'user' | 'assistant'
  content: string
}

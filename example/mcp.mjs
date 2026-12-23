import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line)
  if (id == null) continue
  let result
  if (method === 'initialize') {
    result = { protocolVersion: params.protocolVersion, serverInfo: { name: 'word-tools', version: '1' }, capabilities: { tools: {} } }
  } else if (method === 'tools/list') {
    result = { tools: [{ name: 'word_count', description: 'Count words in the supplied text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] }
  } else if (method === 'tools/call' && params.name === 'word_count') {
    result = { content: [{ type: 'text', text: String(params.arguments.text.split(/\s+/).filter(Boolean).length) }] }
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}

import { describe, it, expect } from 'vitest'
import { parts, sensitive } from '../src/agentLogic'
describe('agent review', () => {
  it('distinguishes multiple changes from read requests', () => {
    const result = parts('Текст\n```file:src/main.ts\nlet a = 1\n```\n```read:test.ts\n```')
    expect(result.filter((p) => p.kind !== 'markdown')).toEqual([
      { kind: 'file', path: 'src/main.ts', text: 'let a = 1\n' },
      { kind: 'read', path: 'test.ts', text: '' },
    ])
  })
  it('does not apply incomplete output or normal code', () => {
    for (const text of ['```file:test.ts\npartial', '```ts\nexample\n```'])
      expect(parts(text)[0].kind).toBe('markdown')
  })
  it('skips common secret files', () => {
    for (const p of ['.env', 'api/.env.local', 'id_rsa', 'cert.pem', '.ssh/config', 'sub/.npmrc'])
      expect(sensitive(p)).toBe(true)
    expect(sensitive('src/env.ts')).toBe(false)
  })
})

import { duration } from '../src/agentLogic'
it('displays elapsed time consistently', () => {
  expect(duration(200)).toBe('0,2 с')
  expect(duration(65500)).toBe('1 мин 5,5 с')
})
it('extracts one tool request with no implicit invocation', () => {
  const fence = String.fromCharCode(96).repeat(3)
  expect(parts(fence + 'mcp:abcd/count\n{}\n' + fence)).toEqual([
    { kind: 'mcp', path: 'abcd/count', text: '{}\n' },
  ])
})

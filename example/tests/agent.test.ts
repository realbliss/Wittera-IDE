import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Agent } from '../src/agent.ts'

test('Агент отвечает локально', async () => {
  const agent = new Agent({})
  assert.match(await agent.run('Привет'), /Привет/)
  assert.match(await agent.run('Который час?'), /:/)
})

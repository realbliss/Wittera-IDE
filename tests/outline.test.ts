import { it, expect } from 'vitest'
import { symbols } from '../src/outline'
it('navigates to declaration lines, skipping control flow and comments', () => {
  expect(
    symbols('export class Agent {\n  // function skip\n  async run() {\n if (ok) {\n\n}\n}\n}'),
  ).toEqual([
    { line: 1, label: 'Agent' },
    { line: 3, label: 'run' },
  ])
  expect(symbols('pub async fn send(){\n}\n# Настройка')).toEqual([
    { line: 1, label: 'send' },
    { line: 3, label: 'Настройка' },
  ])
})

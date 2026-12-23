import { Agent } from './agent.ts'

const agent = new Agent({})
const prompt = process.argv.slice(2).join(' ') || 'Привет!'
console.log(await agent.run(prompt))

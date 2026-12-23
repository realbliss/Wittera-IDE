import { mac, quoteFile } from './platform'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

export const win = getCurrentWindow()
export const call = invoke
export type Entry = { path: string; dir: boolean }
export type Hit = { path: string; line: number; preview: string }
export type Doc = { path: string; text: string; saved: string }
export type Profile = { id: string; name: string; model: string; endpoint: string; hasKey: boolean }
export type Notify = (message: string) => void
export type Open = (path: string, line?: number) => Promise<void>
export const nameOf = (p: string) => p.split(/[\\/]/).at(-1) || p
export const ext = (p: string) => nameOf(p).split('.').pop()!.toLowerCase()
export const language = (p: string) =>
  (
    ({
      ts: 'TypeScript',
      tsx: 'TypeScript JSX',
      js: 'JavaScript',
      mjs: 'JavaScript',
      jsx: 'JavaScript JSX',
      json: 'JSON',
      py: 'Python',
      rs: 'Rust',
      go: 'Go',
      cpp: 'C++',
      cs: 'C#',
      c: 'C',
      css: 'CSS',
      md: 'Markdown',
      html: 'HTML',
      java: 'Java',
      vue: 'Vue',
      sh: 'Shell',
      ps1: 'PowerShell',
      toml: 'TOML',
      yml: 'YAML',
      yaml: 'YAML',
      php: 'PHP',
      sql: 'SQL',
      xml: 'XML',
      rb: 'Ruby',
      kt: 'Kotlin',
    }) as Record<string, string>
  )[ext(p)] || 'Текст'
export function normalize(text: string) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}
export function format(text: string, old: string) {
  const prefix = old.startsWith('\uFEFF') ? '\uFEFF' : ''
  return prefix + normalize(text).replace(/\n/g, old.includes('\r\n') ? '\r\n' : '\n')
}
export const dirty = (d: Doc) => d.text !== normalize(d.saved)
export function read(root: string, path: string) {
  return call<string>('read_file', { root, path })
}
export function write(root: string, path: string, text: string, expected: string | null) {
  return call<void>('write_file', { root, path, text, expected })
}
export function runner(path: string) {
  const quoted = quoteFile(path)
  switch (ext(path)) {
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'ts':
      return 'node ' + quoted
    case 'py':
      return (mac ? 'python3 ' : 'python ') + quoted
    case 'ps1':
      return (mac ? 'pwsh -File ' : '& ') + quoted
    case 'sh':
    case 'zsh':
      return mac ? (ext(path) === 'sh' ? 'sh ' : 'zsh ') + quoted : ''
    case 'go':
      return 'go run ' + quoted
    case 'rs':
      return 'cargo run'
    case 'rb':
      return 'ruby ' + quoted
    case 'java':
      return 'java ' + quoted
    case 'php':
      return 'php ' + quoted
    default:
      return ''
  }
}
export function lookup(root: string, query: string, names = true) {
  return call<Hit[]>('search', { root, query, names })
}

export const mac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || '')
export const terminalName = mac ? 'zsh' : 'PowerShell'
export const osName = mac ? 'macOS' : 'Windows'
export const protection = mac ? 'Связка ключей macOS' : 'Windows DPAPI'
export function shortcut(text?: string) {
  if (!mac || !text) return text
  return text.replace('Ctrl Y', '⌘ Shift Z').replace('Ctrl', '⌘').replace('Alt F4', '⌘ Q')
}
export function quoteFile(path: string, apple = mac) {
  return "'./" + path.replaceAll("'", apple ? "'\\''" : "''") + "'"
}

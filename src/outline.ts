export function symbols(text: string) {
  const result: { line: number; label: string }[] = []
  const rows = text.split('\n')
  for (let i = 0; i < rows.length && result.length < 150; i++) {
    const row = rows[i].trim()
    const value =
      row.match(
        /^(?:(?:export|pub|default|async|abstract|static|private|public|protected|unsafe)\s+)*(?:class|function|def|fn|func|struct|interface|enum|trait|type|mod|namespace|const)\s+([$\w]+)/,
      )?.[1] ??
      row.match(
        /^(?:(?:async|public|private|protected|static|get|set)\s+)*([a-zA-Z_$][\w$]*)\s*\([^;]*\)[^;]*\{\s*$/,
      )?.[1] ??
      row.match(/^#{1,4}\s+(.+)/)?.[1]
    if (value && !['if', 'while', 'for', 'switch', 'catch', 'with'].includes(value))
      result.push({ line: i + 1, label: value })
  }
  return result
}

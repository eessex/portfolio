/** RFC 4180 CSV for the alt text round trip: a header row, then data. */

function quote(value: string): string {
  return /[",\r\n]/.test(value)
    ? `"${value.replace(/"/g, '""')}"`
    : value
}

export function toCsv(
  columns: readonly string[],
  rows: Record<string, string | undefined>[]
): string {
  const lines = [
    columns.map(quote).join(','),
    ...rows.map((row) =>
      columns.map((column) => quote(row[column] ?? '')).join(',')
    )
  ]
  return `${lines.join('\n')}\n`
}

/** Rows keyed by the header row's names; blank lines are skipped. */
export function parseCsv(text: string): Record<string, string>[] {
  const records: string[][] = []
  let record: string[] = []
  let field = ''
  let isQuoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (isQuoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (char === '"') {
        isQuoted = false
      } else {
        field += char
      }
    } else if (char === '"') {
      isQuoted = true
    } else if (char === ',') {
      record.push(field)
      field = ''
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++
      record.push(field)
      records.push(record)
      record = []
      field = ''
    } else {
      field += char
    }
  }
  if (isQuoted) throw new Error('Unclosed quote in CSV')
  if (field || record.length) {
    record.push(field)
    records.push(record)
  }

  const [header, ...data] = records.filter(
    (r) => r.length > 1 || r[0] !== ''
  )
  if (!header) return []
  // a spreadsheet may add a byte order mark
  header[0] = header[0]!.replace(/^﻿/, '')
  return data.map((r) =>
    Object.fromEntries(header.map((name, i) => [name, r[i] ?? '']))
  )
}

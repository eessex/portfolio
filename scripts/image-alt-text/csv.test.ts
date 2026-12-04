/**
 * @jest-environment node
 */
import { parseCsv, toCsv } from './csv'

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const rows = [
      { id: '1', alt: 'A "big", bold\nsign' },
      { id: '2', alt: '' }
    ]
    expect(parseCsv(toCsv(['id', 'alt'], rows))).toEqual(rows)
  })

  it('writes blanks for missing values', () => {
    expect(toCsv(['id', 'alt'], [{ id: '1' }])).toBe('id,alt\n1,\n')
  })

  it('reads CRLF, a byte order mark and blank lines', () => {
    expect(parseCsv('﻿id,alt\r\n1,Dog\r\n\r\n2,"Cat"')).toEqual([
      { id: '1', alt: 'Dog' },
      { id: '2', alt: 'Cat' }
    ])
  })

  it('refuses an unclosed quote', () => {
    expect(() => parseCsv('id,alt\n1,"Dog')).toThrow(/Unclosed/)
  })
})

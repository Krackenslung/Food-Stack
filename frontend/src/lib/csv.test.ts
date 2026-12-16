import { describe, expect, it } from 'vitest'
import { csvCell, toCsv } from './csv'

describe('csv export', () => {
  it('quotes commas, quotes and line breaks', () => {
    expect(csvCell('plain')).toBe('plain')
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvCell('two\nlines')).toBe('"two\nlines"')
  })

  it('defuses spreadsheet formulas but keeps plain negative numbers', () => {
    expect(csvCell('=SUM(A1:A9)')).toBe("'=SUM(A1:A9)")
    expect(csvCell('@cmd')).toBe("'@cmd")
    expect(csvCell('-5')).toBe('-5')
    expect(csvCell(-5)).toBe('-5')
  })

  it('joins rows with CRLF', () => {
    expect(
      toCsv([
        ['Name', 'Stock'],
        ['Beef, patty', 140],
      ]),
    ).toBe('Name,Stock\r\n"Beef, patty",140')
  })
})

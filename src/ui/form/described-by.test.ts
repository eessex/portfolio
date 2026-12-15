import { describedBy } from '@/ui/form/described-by'

describe('describedBy', () => {
  it('joins the given ids in order', () => {
    expect(describedBy('a', 'b c', 'd')).toBe('a b c d')
  })

  it('skips falsy ids', () => {
    expect(describedBy(false, 'a', undefined, 0, null, '', 'b')).toBe(
      'a b'
    )
  })

  it('is undefined with no ids left', () => {
    expect(describedBy(false, undefined, '')).toBeUndefined()
    expect(describedBy()).toBeUndefined()
  })
})

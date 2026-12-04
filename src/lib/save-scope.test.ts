import {
  markSaveCommitted,
  onSaveOutcome,
  withSaveScope
} from '@/lib/save-scope'

const tick = (ms = 5) =>
  new Promise((resolve) => setTimeout(resolve, ms))

describe('withSaveScope', () => {
  it('tells handlers the save was committed when it succeeds', async () => {
    const handler = jest.fn()
    const res = await withSaveScope(
      async () => {
        onSaveOutcome(handler)
        return { ok: true }
      },
      (res) => res.ok
    )

    expect(res).toEqual({ ok: true })
    expect(handler).toHaveBeenCalledWith(true)
  })

  it('tells handlers it failed for a failed result or a throw', async () => {
    const handler = jest.fn()
    await withSaveScope(
      async () => {
        onSaveOutcome(handler)
        return { ok: false }
      },
      (res) => res.ok
    )
    await expect(
      withSaveScope(async () => {
        onSaveOutcome(handler)
        throw new Error('nope')
      })
    ).rejects.toThrow('nope')

    expect(handler.mock.calls).toEqual([[false], [false]])
  })

  it('lets a failed save mark its writes as kept', async () => {
    const handler = jest.fn()
    await expect(
      withSaveScope(async () => {
        onSaveOutcome(handler)
        markSaveCommitted()
        throw new Error('partly saved')
      })
    ).rejects.toThrow('partly saved')

    expect(handler).toHaveBeenCalledWith(true)
  })

  it('joins a nested scope to the outer save, whose outcome decides', async () => {
    const handler = jest.fn()
    await withSaveScope(
      async () => {
        await withSaveScope(async () => onSaveOutcome(handler))
        expect(handler).not.toHaveBeenCalled()
        return { ok: false }
      },
      (res) => res.ok
    )

    expect(handler).toHaveBeenCalledWith(false)
  })

  it('waits for nested saves a rejected Promise.all left running', async () => {
    const handler = jest.fn()
    const slowSave = () =>
      withSaveScope(async () => {
        await tick()
        onSaveOutcome(handler)
      })

    await expect(
      withSaveScope(async () => {
        await Promise.all([
          slowSave(),
          Promise.reject(new Error('fast failure'))
        ])
      })
    ).rejects.toThrow('fast failure')

    expect(handler).toHaveBeenCalledWith(false)
  })

  it('logs a failing handler without failing the save', async () => {
    const errorSpy = jest
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const other = jest.fn()

    const res = await withSaveScope(async () => {
      onSaveOutcome(() => {
        throw new Error('cleanup failed')
      })
      onSaveOutcome(other)
      return 'saved'
    })

    expect(res).toBe('saved')
    expect(other).toHaveBeenCalledWith(true)
    expect(errorSpy).toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  it('refuses a handler outside any save', () => {
    expect(() => onSaveOutcome(jest.fn())).toThrow(
      'needs a save scope'
    )
  })
})

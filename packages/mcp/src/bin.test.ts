import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./server', () => ({
  startServer: vi.fn(),
}))

describe('bin', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetAllMocks()
  })

  it.each([
    { initial: undefined, expected: '1' },
    { initial: 'user-value', expected: 'user-value' },
  ])(
    'starts the server with NoDefaultCurrentDirectoryInExePath=$expected when it was $initial',
    async ({ initial, expected }) => {
      vi.resetModules()
      vi.stubEnv('NoDefaultCurrentDirectoryInExePath', initial)
      const valueAtStart = vi.fn<(value: string | undefined) => void>()
      const { startServer } = await import('./server')
      vi.mocked(startServer).mockImplementation(async () =>
        valueAtStart(process.env.NoDefaultCurrentDirectoryInExePath)
      )

      await import('./bin')

      expect(valueAtStart).toHaveBeenCalledExactlyOnceWith(expected)
    }
  )
})

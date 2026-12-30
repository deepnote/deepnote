import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./cli', () => ({
  run: vi.fn(),
}))

describe('bin', () => {
  beforeEach(() => {
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined)
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetAllMocks()
  })

  it('calls run() when imported', async () => {
    vi.resetModules()

    const { run } = await import('./cli')

    await import('./bin')

    expect(run).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledWith()
  })

  it.each([
    { initial: undefined, expected: '1' },
    { initial: 'user-value', expected: 'user-value' },
  ])('runs with NoDefaultCurrentDirectoryInExePath=$expected when it was $initial', async ({ initial, expected }) => {
    vi.resetModules()
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', initial)
    const valueAtRun = vi.fn<(value: string | undefined) => void>()
    const { run } = await import('./cli')
    vi.mocked(run).mockImplementation(() => valueAtRun(process.env.NoDefaultCurrentDirectoryInExePath))

    await import('./bin')

    expect(valueAtRun).toHaveBeenCalledExactlyOnceWith(expected)
  })
})

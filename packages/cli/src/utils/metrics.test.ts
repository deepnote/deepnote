import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest'
import { resetOutputConfig } from '../output'
import {
  type BlockProfile,
  createProgressBar,
  displayMetrics,
  displayProfileSummary,
  fetchMetrics,
  formatBytes,
  formatMemoryDelta,
  type JupyterMetricsResponse,
} from './metrics'

function getOutput(spy: Mock): string {
  return spy.mock.calls.map(call => call.join(' ')).join('\n')
}

describe('metrics utilities', () => {
  describe('formatBytes', () => {
    it('formats small values as MB', () => {
      expect(formatBytes(104857600)).toBe('100MB') // 100MB
      expect(formatBytes(52428800)).toBe('50MB') // 50MB
      expect(formatBytes(1048576)).toBe('1MB') // 1MB
    })

    it('formats large values as GB', () => {
      expect(formatBytes(1073741824)).toBe('1.0GB') // 1GB
      expect(formatBytes(2147483648)).toBe('2.0GB') // 2GB
      expect(formatBytes(5368709120)).toBe('5.0GB') // 5GB
    })

    it('formats values just under 1GB as MB', () => {
      expect(formatBytes(1073741823)).toBe('1024MB') // Just under 1GB
    })

    it('formats fractional GB values', () => {
      expect(formatBytes(1610612736)).toBe('1.5GB') // 1.5GB
      expect(formatBytes(2684354560)).toBe('2.5GB') // 2.5GB
    })
  })

  describe('createProgressBar', () => {
    it('creates empty bar for 0%', () => {
      const bar = createProgressBar(0, 10)
      expect(bar).toContain('░'.repeat(10))
      expect(bar).not.toContain('█')
    })

    it('creates full bar for 100%', () => {
      const bar = createProgressBar(100, 10)
      expect(bar).toContain('█'.repeat(10))
    })

    it('creates half-filled bar for 50%', () => {
      const bar = createProgressBar(50, 10)
      expect(bar).toContain('█'.repeat(5))
      expect(bar).toContain('░'.repeat(5))
    })

    it('rounds to nearest filled block', () => {
      // 25% of 10 = 2.5, rounds to 3
      const bar = createProgressBar(25, 10)
      expect(bar).toContain('█'.repeat(3))
      expect(bar).toContain('░'.repeat(7))
    })

    it('creates bar with correct structure for various percentages', () => {
      // Low usage
      const lowBar = createProgressBar(30, 10)
      expect(lowBar).toContain('[')
      expect(lowBar).toContain(']')

      // Medium usage
      const medBar = createProgressBar(70, 10)
      expect(medBar).toContain('[')
      expect(medBar).toContain(']')

      // High usage
      const highBar = createProgressBar(90, 10)
      expect(highBar).toContain('[')
      expect(highBar).toContain(']')
    })
  })

  describe('fetchMetrics', () => {
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('fetches metrics from correct URL', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () =>
          Promise.resolve({
            rss: 100000000,
            limits: { memory: { rss: 0 } },
            cpu_percent: 25,
            cpu_count: 4,
          }),
      })
      vi.stubGlobal('fetch', mockFetch)

      await fetchMetrics(8888, 'server-token')

      expect(mockFetch).toHaveBeenCalledWith(
        'http://127.0.0.1:8888/api/metrics/v1',
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      )
    })

    it('returns metrics on success', async () => {
      const expectedMetrics = {
        rss: 100000000,
        limits: { memory: { rss: 200000000 } },
        cpu_percent: 25.5,
        cpu_count: 8,
      }
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(expectedMetrics),
        })
      )

      const result = await fetchMetrics(8888, 'server-token')

      expect(result).toEqual(expectedMetrics)
    })

    it('returns null on non-ok response', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
        })
      )

      const result = await fetchMetrics(8888, 'server-token')

      expect(result).toBeNull()
    })

    it('returns null on fetch error', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Connection refused')))

      const result = await fetchMetrics(8888, 'server-token')

      expect(result).toBeNull()
    })

    it('uses custom port and token', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ rss: 0, limits: { memory: { rss: 0 } }, cpu_percent: 0, cpu_count: 1 }),
      })
      vi.stubGlobal('fetch', mockFetch)

      await fetchMetrics(9000, 'server-token')

      expect(mockFetch).toHaveBeenCalledWith(
        'http://127.0.0.1:9000/api/metrics/v1',
        expect.objectContaining({ headers: { Authorization: 'token server-token' } })
      )
    })
  })

  describe('displayMetrics', () => {
    let consoleSpy: Mock

    beforeEach(() => {
      consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      resetOutputConfig()
    })

    afterEach(() => {
      consoleSpy.mockRestore()
    })

    it('displays CPU and memory', () => {
      const metrics: JupyterMetricsResponse = {
        rss: 104857600, // 100MB
        limits: { memory: { rss: 0 } },
        cpu_percent: 25.5,
        cpu_count: 4,
      }

      displayMetrics(metrics)

      const output = getOutput(consoleSpy)
      expect(output).toContain('CPU:')
      expect(output).toContain('25.5%')
      expect(output).toContain('Memory:')
      expect(output).toContain('100MB')
    })

    it('displays memory with limit when set', () => {
      const metrics: JupyterMetricsResponse = {
        rss: 536870912, // 512MB
        limits: { memory: { rss: 1073741824 } }, // 1GB limit
        cpu_percent: 50,
        cpu_count: 4,
      }

      displayMetrics(metrics)

      const output = getOutput(consoleSpy)
      expect(output).toContain('512MB')
      expect(output).toContain('1.0GB')
    })

    it('displays only used memory when no limit', () => {
      const metrics: JupyterMetricsResponse = {
        rss: 209715200, // 200MB
        limits: { memory: { rss: 0 } }, // No limit
        cpu_percent: 10,
        cpu_count: 2,
      }

      displayMetrics(metrics)

      const output = getOutput(consoleSpy)
      expect(output).toContain('200MB')
      // Should not contain a second memory value (no limit display)
      expect(output.match(/\d+MB/g)?.length).toBe(1)
    })
  })

  describe('formatMemoryDelta', () => {
    it('formats positive delta with plus sign', () => {
      expect(formatMemoryDelta(104857600)).toBe('+100MB') // +100MB
      expect(formatMemoryDelta(52428800)).toBe('+50MB') // +50MB
    })

    it('formats negative delta with minus sign', () => {
      expect(formatMemoryDelta(-104857600)).toBe('-100MB') // -100MB
      expect(formatMemoryDelta(-52428800)).toBe('-50MB') // -50MB
    })

    it('formats zero delta with plus sign', () => {
      expect(formatMemoryDelta(0)).toBe('+0MB')
    })

    it('formats large positive delta in GB', () => {
      expect(formatMemoryDelta(1073741824)).toBe('+1.0GB') // +1GB
      expect(formatMemoryDelta(2147483648)).toBe('+2.0GB') // +2GB
    })

    it('formats large negative delta in GB', () => {
      expect(formatMemoryDelta(-1073741824)).toBe('-1.0GB') // -1GB
      expect(formatMemoryDelta(-2147483648)).toBe('-2.0GB') // -2GB
    })
  })

  describe('displayProfileSummary', () => {
    let consoleSpy: Mock

    beforeEach(() => {
      consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      resetOutputConfig()
    })

    afterEach(() => {
      consoleSpy.mockRestore()
    })

    it('does nothing for empty profiles', () => {
      displayProfileSummary([])

      expect(consoleSpy).not.toHaveBeenCalled()
    })

    it('displays profile summary header', () => {
      const profiles: BlockProfile[] = [
        {
          id: '1',
          label: 'Code: test',
          durationMs: 100,
          memoryBefore: 0,
          memoryAfter: 104857600,
          memoryDelta: 104857600,
        },
      ]

      displayProfileSummary(profiles)

      const output = getOutput(consoleSpy)
      expect(output).toContain('Profile Summary:')
    })

    it('displays block profiles sorted by duration', () => {
      const profiles: BlockProfile[] = [
        { id: '1', label: 'Fast block', durationMs: 50, memoryBefore: 0, memoryAfter: 0, memoryDelta: 0 },
        { id: '2', label: 'Slow block', durationMs: 500, memoryBefore: 0, memoryAfter: 0, memoryDelta: 0 },
        { id: '3', label: 'Medium block', durationMs: 200, memoryBefore: 0, memoryAfter: 0, memoryDelta: 0 },
      ]

      displayProfileSummary(profiles)

      const output = getOutput(consoleSpy)
      // Slow block should appear before Fast block (sorted by duration desc)
      const slowIndex = output.indexOf('Slow block')
      const fastIndex = output.indexOf('Fast block')
      expect(slowIndex).toBeLessThan(fastIndex)
    })

    it('displays memory delta for each block', () => {
      const profiles: BlockProfile[] = [
        { id: '1', label: 'Block A', durationMs: 100, memoryBefore: 0, memoryAfter: 104857600, memoryDelta: 104857600 },
      ]

      displayProfileSummary(profiles)

      const output = getOutput(consoleSpy)
      expect(output).toContain('+100MB')
    })

    it('displays total row', () => {
      const profiles: BlockProfile[] = [
        { id: '1', label: 'Block A', durationMs: 100, memoryBefore: 0, memoryAfter: 52428800, memoryDelta: 52428800 },
        {
          id: '2',
          label: 'Block B',
          durationMs: 200,
          memoryBefore: 52428800,
          memoryAfter: 104857600,
          memoryDelta: 52428800,
        },
      ]

      displayProfileSummary(profiles)

      const output = getOutput(consoleSpy)
      expect(output).toContain('Total')
      expect(output).toContain('300ms') // 100 + 200
      expect(output).toContain('+100MB') // 50MB + 50MB
    })

    it('handles negative memory delta', () => {
      const profiles: BlockProfile[] = [
        {
          id: '1',
          label: 'Block A',
          durationMs: 100,
          memoryBefore: 104857600,
          memoryAfter: 52428800,
          memoryDelta: -52428800,
        },
      ]

      displayProfileSummary(profiles)

      const output = getOutput(consoleSpy)
      expect(output).toContain('-50MB')
    })
  })
})

import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { deserializeDeepnoteFile } from '@deepnote/blocks'
import type { saveExecutionSnapshot } from '@deepnote/convert'
import {
  ApiError,
  type ApiIntegration,
  type DatabaseIntegrationConfig,
  DEFAULT_API_URL,
  DEFAULT_INTEGRATIONS_FILE,
} from '@deepnote/database-integrations'
import { Command } from 'commander'
import { afterEach, beforeEach, describe, expect, it, type Mock, type MockedFunction, vi } from 'vitest'
import { stringify } from 'yaml'
import { DEEPNOTE_TOKEN_ENV } from '../constants'

// Create mock engine functions
const mockStart = vi.fn()
const mockStop = vi.fn()
const mockRunFile = vi.fn()
const mockRunProject = vi.fn()
const mockConstructor = vi.fn()
let mockServerPort: number | null = 8888
const mockGetBlockDependencies = vi.fn()
const mockGetDagForBlocks =
  vi.fn<
    (...args: unknown[]) => Promise<{
      dag: { nodes: unknown[]; edges: unknown[]; modulesEdges: unknown[] }
      blocksWithErrorInContentDeps: unknown[]
      newlyComputedBlocksContentDeps: unknown[]
    }>
  >()
mockGetDagForBlocks.mockResolvedValue({
  dag: { nodes: [], edges: [], modulesEdges: [] },
  blocksWithErrorInContentDeps: [],
  newlyComputedBlocksContentDeps: [],
})
const mockGetUpstreamBlocks = vi.fn()

// Mock @deepnote/runtime-core before importing run
vi.mock('@deepnote/runtime-core', async importOriginal => {
  const actual = await importOriginal<typeof import('@deepnote/runtime-core')>()
  return {
    ...actual,
    ExecutionEngine: class MockExecutionEngine {
      start = mockStart
      stop = mockStop
      runFile = mockRunFile
      runProject = mockRunProject

      get serverPort() {
        return mockServerPort
      }

      get serverToken() {
        return 'server-token'
      }

      constructor(config: { pythonEnv: string; workingDirectory: string }) {
        mockConstructor(config)
      }
    },
    detectDefaultPython: () => 'python',
    resolvePythonExecutable: (pythonPath: string) => Promise.resolve(pythonPath),
    resolveProjectPython: (options: Parameters<typeof actual.resolveProjectPython>[0]) =>
      actual.resolveProjectPython({ ...options, localVenv: false }),
  }
})

// Mock @deepnote/reactivity for validateRequirements tests
vi.mock('@deepnote/reactivity', () => {
  return {
    getBlockDependencies: (...args: unknown[]) => mockGetBlockDependencies(...args),
    getUpstreamBlocks: (...args: unknown[]) => mockGetUpstreamBlocks(...args),
    getDagForBlocks: (...args: unknown[]) => mockGetDagForBlocks(...args),
  }
})

// Mock integrations module for testing integration validation
const mockParseIntegrationsFile = vi.fn()
vi.mock('../integrations/parse-integrations', () => {
  return {
    parseIntegrationsFile: (...args: unknown[]) => mockParseIntegrationsFile(...args),
    getDefaultIntegrationsFilePath: (dir: string) => join(dir, DEFAULT_INTEGRATIONS_FILE),
  }
})
// Mock fetchIntegrations for API integration tests
const mockFetchIntegrations =
  vi.fn<(baseUrl: string, token: string, integrationIds?: string[]) => Promise<ApiIntegration[]>>()
vi.mock('@deepnote/database-integrations', async importOriginal => {
  const actual = await importOriginal<typeof import('@deepnote/database-integrations')>()
  return {
    ...actual,
    fetchIntegrations: (...args: Parameters<typeof actual.fetchIntegrations>) => mockFetchIntegrations(...args),
  }
})

// Mock injectIntegrationEnvVarsAndCheckCredentials for testing integration env var injection
const mockInjectIntegrationEnvVarsAndCheckCredentials =
  vi.fn<
    (
      integrations: unknown[],
      workingDirectory: string,
      sqlIntegrationIds: string[],
      options: { refreshFederatedTokens: boolean }
    ) => Promise<string[]>
  >()
mockInjectIntegrationEnvVarsAndCheckCredentials.mockResolvedValue([])
vi.mock('../integrations/inject-integration-env-vars', () => ({
  injectIntegrationEnvVarsAndCheckCredentials: (
    ...args: [unknown[], string, string[], { refreshFederatedTokens: boolean }]
  ) => mockInjectIntegrationEnvVarsAndCheckCredentials(...args),
}))

// Mock openDeepnoteFileInCloud for --open flag tests
const mockOpenDeepnoteFileInCloud = vi.fn()
vi.mock('../utils/open-file-in-cloud', () => ({
  openDeepnoteFileInCloud: (...args: unknown[]) => mockOpenDeepnoteFileInCloud(...args),
}))

// Mock the shared snapshot helper to prevent writing to real files during tests. Only override
// saveExecutionSnapshot — run.ts also imports InitNotebookResolutionError,
// resolveAndComposeInitIfNeeded and LoadedRunnableFile from @deepnote/convert, so the rest must be preserved.
const mockSaveExecutionSnapshot: MockedFunction<typeof saveExecutionSnapshot> = vi.fn().mockResolvedValue({
  snapshotPath: '/mock/snapshot.snapshot.deepnote',
  timestampedSnapshotPath: '/mock/snapshot-timestamped.snapshot.deepnote',
})
vi.mock('@deepnote/convert', async importOriginal => {
  const actual = await importOriginal<typeof import('@deepnote/convert')>()
  return {
    ...actual,
    saveExecutionSnapshot: (...args: Parameters<typeof saveExecutionSnapshot>) => mockSaveExecutionSnapshot(...args),
  }
})

import { ExecutionTimeoutError, KernelDiedError, ServerLaunchError } from '@deepnote/runtime-core'
import { IntegrationAuthenticationError } from '../federated-auth/resolve-bigquery-sql-env-vars'
import { setOutputConfig } from '../output'
import { createRunAction, MissingInputError, MissingIntegrationError, type RunOptions } from './run'

// Helper to parse JSON from console output
function getJsonOutput(spy: Mock): unknown {
  const calls = spy.mock.calls.map(call => call.join(' ')).join('\n')
  return JSON.parse(calls)
}

// Example files relative to project root
const HELLO_WORLD_FILE = join('examples', '1_hello_world.deepnote')
const BLOCKS_FILE = join('examples', '2_blocks.deepnote')
const INTEGRATIONS_FILE = join('examples', '3_integrations.deepnote')
const MULTI_SELECT_FILE = join('test-fixtures', 'formats', 'deepnote', 'with-multi-select.deepnote')

// The INTEGRATIONS_FILE has a SQL block referencing this integration ID
const REQUIRED_INTEGRATION_ID = '100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d'

const INTEGRATIONS_FILE_SQL_BLOCK_ID = '13db6a85530043f5aad25fdcc34f6329'
const INTEGRATIONS_FILE_CODE_BLOCK_ID = '3d9000d7403f08ed8c829e0f1d13f09e'

function parseDeepnoteFixture(path: string) {
  return deserializeDeepnoteFile(fs.readFileSync(path, 'utf-8'))
}

// Test helpers
interface ExecutionSummary {
  totalBlocks: number
  executedBlocks: number
  failedBlocks: number
  totalDurationMs: number
}

interface MockBlockExecutionResult {
  blockId: string
  blockType: string
  success: boolean
  outputs: Array<{ output_type: 'stream'; name: 'stdout' | 'stderr'; text: string }>
  executionCount: number | null
  durationMs: number
  error?: Error
  failureCategory?: string
}

const TEST_BLOCK = {
  id: 'b1',
  type: 'code',
  content: '',
  blockGroup: 'g1',
  sortingKey: 'a0',
  metadata: {},
} as const

const TEST_BLOCK_RESULT_BASE: MockBlockExecutionResult = {
  blockId: TEST_BLOCK.id,
  blockType: TEST_BLOCK.type,
  success: true,
  outputs: [],
  executionCount: 1,
  durationMs: 5,
}

function setupSuccessfulRun(summary: Partial<ExecutionSummary> = {}) {
  const defaultSummary: ExecutionSummary = {
    totalBlocks: 1,
    executedBlocks: 1,
    failedBlocks: 0,
    totalDurationMs: 100,
    ...summary,
  }
  mockStart.mockResolvedValue(undefined)
  mockRunFile.mockResolvedValue(defaultSummary)
  mockRunProject.mockResolvedValue(defaultSummary)
  mockStop.mockResolvedValue(undefined)
  return defaultSummary
}

function setupStartFailure(error: string | Error) {
  mockStart.mockRejectedValue(typeof error === 'string' ? new Error(error) : error)
  mockStop.mockResolvedValue(undefined)
}

function setupRunFileFailure(errorMessage: string) {
  mockStart.mockResolvedValue(undefined)
  mockRunFile.mockRejectedValue(new Error(errorMessage))
  mockRunProject.mockRejectedValue(new Error(errorMessage))
  mockStop.mockResolvedValue(undefined)
}

function getOutput(spy: Mock): string {
  return spy.mock.calls.map(call => call.join(' ')).join('\n')
}

function getLogCalls(spy: Mock): string[] {
  return spy.mock.calls.map((call: unknown[]) => call.join(' '))
}

function setupStreamingRun({
  streamedOutputs = [],
  result,
}: {
  streamedOutputs?: MockBlockExecutionResult['outputs']
  result: MockBlockExecutionResult
}) {
  mockStart.mockResolvedValue(undefined)
  mockRunProject.mockImplementation(async (_file, options) => {
    await options?.onBlockStart?.(TEST_BLOCK, 0, 1)
    for (const blockOutput of streamedOutputs) {
      await options?.onOutput?.(TEST_BLOCK.id, blockOutput)
    }
    await options?.onBlockDone?.(result)
    return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: result.durationMs }
  })
  mockStop.mockResolvedValue(undefined)
}

describe('run command', () => {
  describe('runDeepnoteProject via createRunAction', () => {
    let program: Command
    let action: (path: string, options: RunOptions) => Promise<void>
    let consoleLogSpy: Mock
    let consoleErrorSpy: Mock
    let stdoutWriteSpy: Mock
    let programErrorSpy: Mock
    let originalExitCode: typeof process.exitCode

    beforeEach(() => {
      originalExitCode = process.exitCode

      vi.clearAllMocks()
      vi.restoreAllMocks()
      vi.unstubAllEnvs()

      // Ensure DEEPNOTE_TOKEN is not set by default (tests that need it will stub it)
      delete process.env[DEEPNOTE_TOKEN_ENV]

      // Reset getBlockDependencies to return empty by default (no validation errors)
      mockGetBlockDependencies.mockResolvedValue([])
      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [],
        newlyComputedBlocksContentDeps: [],
      })

      // Reset parseIntegrationsFile to return empty by default (no integrations configured)
      mockParseIntegrationsFile.mockResolvedValue({
        integrations: [],
        issues: [],
      })
      // Reset injectIntegrationEnvVarsAndCheckCredentials to no-op by default
      mockInjectIntegrationEnvVarsAndCheckCredentials.mockResolvedValue([])

      // Reset saveExecutionSnapshot mock
      mockSaveExecutionSnapshot.mockResolvedValue({
        snapshotPath: '/mock/snapshot.snapshot.deepnote',
        timestampedSnapshotPath: '/mock/snapshot-timestamped.snapshot.deepnote',
      })

      program = new Command()
      program.exitOverride()
      action = createRunAction(program)

      consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      stdoutWriteSpy = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      programErrorSpy = vi.spyOn(program, 'error').mockImplementation(() => {
        throw new Error('program.error called')
      })

      process.exitCode = undefined
    })

    afterEach(() => {
      consoleLogSpy.mockRestore()
      consoleErrorSpy.mockRestore()
      stdoutWriteSpy.mockRestore()
      programErrorSpy.mockRestore()
      process.exitCode = originalExitCode
      mockServerPort = 8888
      vi.unstubAllGlobals()
    })

    it('creates ExecutionEngine with correct config', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, {})

      expect(mockConstructor).toHaveBeenCalledWith({
        pythonEnv: 'python',
        workingDirectory: expect.stringContaining('examples'),
      })
    })

    it('uses custom python path when provided', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, { python: '/path/to/venv' })

      expect(mockConstructor).toHaveBeenCalledWith({
        pythonEnv: '/path/to/venv',
        workingDirectory: expect.any(String),
      })
    })

    it('uses custom working directory when provided', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, { cwd: '/custom/work/dir' })

      expect(mockConstructor).toHaveBeenCalledWith({
        pythonEnv: 'python',
        workingDirectory: '/custom/work/dir',
      })
    })

    it('calls engine.start and engine.stop', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, {})

      expect(mockStart).toHaveBeenCalledTimes(1)
      expect(mockStop).toHaveBeenCalledTimes(1)
    })

    it('passes notebook filter option to runProject', async () => {
      setupSuccessfulRun()

      await action(BLOCKS_FILE, { notebook: 'My Notebook' })

      expect(mockRunProject).toHaveBeenCalledWith(
        expect.any(Object), // DeepnoteFile object
        expect.objectContaining({ notebookName: 'My Notebook' })
      )
    })

    it('passes block filter option to runProject', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, { block: 'block-123' })

      expect(mockRunProject).toHaveBeenCalledWith(
        expect.any(Object), // DeepnoteFile object
        expect.objectContaining({ blockId: 'block-123' })
      )
    })

    it('passes upstream blockIds when DAG returns dependencies', async () => {
      setupSuccessfulRun()
      const fixture = parseDeepnoteFixture(BLOCKS_FILE)
      const notebook = fixture.project.notebooks.find(
        candidate =>
          candidate.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-')).length >= 2
      )
      if (!notebook) {
        throw new Error('Expected notebook with at least two executable blocks in fixture')
      }
      const executableBlocks = notebook.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-'))
      const targetBlockId = executableBlocks[executableBlocks.length - 1]?.id
      const upstreamBlockId = executableBlocks[0]?.id
      if (!targetBlockId || !upstreamBlockId) {
        throw new Error('Expected executable blocks in fixture notebook')
      }

      const upstreamBlock = executableBlocks.find(block => block.id === upstreamBlockId)
      const targetBlock = executableBlocks.find(block => block.id === targetBlockId)
      if (!upstreamBlock || !targetBlock) {
        throw new Error('Expected upstream and target blocks in fixture notebook')
      }

      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [upstreamBlock, targetBlock],
        newlyComputedBlocksContentDeps: [],
      })

      await action(BLOCKS_FILE, { block: targetBlockId })

      expect(mockRunProject).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          blockId: targetBlockId,
          blockIds: [upstreamBlockId, targetBlockId],
        })
      )
    })

    it('scopes upstream DAG analysis to target block notebook when --notebook is omitted', async () => {
      setupSuccessfulRun()
      const fixture = parseDeepnoteFixture(BLOCKS_FILE)
      const firstNotebook = fixture.project.notebooks[0]
      const secondNotebook = fixture.project.notebooks[1]
      if (!firstNotebook || !secondNotebook) {
        throw new Error('Expected two notebooks in fixture')
      }

      const targetBlockId = firstNotebook.blocks.find(
        block => block.type === 'code' || block.type.startsWith('input-')
      )?.id
      if (!targetBlockId) {
        throw new Error('Expected executable block in first notebook')
      }

      await action(BLOCKS_FILE, { block: targetBlockId })

      expect(mockGetUpstreamBlocks).toHaveBeenCalledTimes(1)
      const dagBlocks = mockGetUpstreamBlocks.mock.calls[0]?.[0] as Array<{ id: string }> | undefined
      if (!dagBlocks) {
        throw new Error('Expected getUpstreamBlocks to receive blocks')
      }

      const dagBlockIds = new Set(dagBlocks.map(block => block.id))
      const firstNotebookIds = new Set(firstNotebook.blocks.map(block => block.id))
      const secondNotebookIds = new Set(secondNotebook.blocks.map(block => block.id))

      for (const blockId of firstNotebookIds) {
        expect(dagBlockIds.has(blockId)).toBe(true)
      }
      for (const blockId of secondNotebookIds) {
        expect(dagBlockIds.has(blockId)).toBe(false)
      }
    })

    it('uses partial DAG upstream deps when dependency analysis has missing deps', async () => {
      setupSuccessfulRun()
      const fixture = parseDeepnoteFixture(BLOCKS_FILE)
      const notebook = fixture.project.notebooks.find(
        candidate =>
          candidate.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-')).length >= 2
      )
      if (!notebook) {
        throw new Error('Expected notebook with at least two executable blocks in fixture')
      }
      const executableBlocks = notebook.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-'))
      const targetBlockId = executableBlocks[executableBlocks.length - 1]?.id
      const upstreamBlockId = executableBlocks[0]?.id
      if (!targetBlockId || !upstreamBlockId) {
        throw new Error('Expected executable blocks in fixture notebook')
      }

      const upstreamBlock = executableBlocks.find(block => block.id === upstreamBlockId)
      const targetBlock = executableBlocks.find(block => block.id === targetBlockId)
      if (!upstreamBlock || !targetBlock) {
        throw new Error('Expected upstream and target blocks in fixture notebook')
      }

      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'missing-deps',
        blocksToExecuteWithDeps: [upstreamBlock, targetBlock],
        newlyComputedBlocksContentDeps: [
          {
            id: 'broken-block',
            order: 1,
            definedVariables: [],
            usedVariables: [],
            error: { type: 'SyntaxError', message: 'broken' },
          },
        ],
      })

      await action(BLOCKS_FILE, { block: targetBlockId })

      expect(mockRunProject).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          blockId: targetBlockId,
          blockIds: [upstreamBlockId, targetBlockId],
        })
      )
    })

    it('prints parsing and server messages', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, {})

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('Parsing')
      expect(output).toContain('1_hello_world.deepnote')
      expect(output).toContain('Starting deepnote-toolkit server')
      expect(output).toContain('Server ready')
    })

    it('prints success summary for successful execution', async () => {
      setupSuccessfulRun({ totalBlocks: 3, executedBlocks: 3, totalDurationMs: 1500 })

      await action(HELLO_WORLD_FILE, {})

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('Done')
      expect(output).toContain('Executed 3 blocks')
      expect(output).toContain('1.5s')
    })

    it('prints failure summary and sets exitCode when blocks fail', async () => {
      setupSuccessfulRun({ totalBlocks: 3, executedBlocks: 2, failedBlocks: 1 })

      await action(HELLO_WORLD_FILE, {})

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('2/3 blocks executed')
      expect(output).toContain('1 failed')
      expect(process.exitCode).toBe(1)
    })

    it('calls onBlockStart callback with block info', async () => {
      mockStart.mockResolvedValue(undefined)
      mockRunProject.mockImplementation(async (_file, options) => {
        options?.onBlockStart?.(
          { id: 'block-1', type: 'code', content: '# Test block', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
          0,
          2
        )
        return { totalBlocks: 2, executedBlocks: 2, failedBlocks: 0, totalDurationMs: 100 }
      })
      mockStop.mockResolvedValue(undefined)

      await action(HELLO_WORLD_FILE, {})

      const stdoutOutput = stdoutWriteSpy.mock.calls.map(call => call.join('')).join('')
      // Block label now shows content preview (first comment line) instead of type + ID
      expect(stdoutOutput).toContain('[1/2]')
      expect(stdoutOutput).toContain('# Test block')
    })

    it('calls onBlockDone callback and prints check mark for success', async () => {
      mockStart.mockResolvedValue(undefined)
      mockRunProject.mockImplementation(async (_file, options) => {
        options?.onBlockDone?.({
          blockId: 'block-1',
          blockType: 'code',
          success: true,
          outputs: [],
          executionCount: 1,
          durationMs: 50,
        })
        return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
      })
      mockStop.mockResolvedValue(undefined)

      await action(HELLO_WORLD_FILE, {})

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('✓')
      expect(output).toContain('50ms')
    })

    it('prints X mark for failed block', async () => {
      mockStart.mockResolvedValue(undefined)
      mockRunProject.mockImplementation(async (_file, options) => {
        options?.onBlockDone?.({
          blockId: 'block-1',
          blockType: 'code',
          success: false,
          outputs: [],
          executionCount: 1,
          durationMs: 50,
        })
        return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 1, totalDurationMs: 50 }
      })
      mockStop.mockResolvedValue(undefined)

      await action(HELLO_WORLD_FILE, {})

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('✗')
    })

    it('renders outputs in non-JSON mode and adds blank line', async () => {
      mockStart.mockResolvedValue(undefined)
      mockRunProject.mockImplementation(async (_file, options) => {
        options?.onBlockStart?.({ id: 'b1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} }, 0, 1)
        options?.onBlockDone?.({
          blockId: 'b1',
          blockType: 'code',
          success: true,
          outputs: [
            { output_type: 'stream', name: 'stdout', text: 'Hello World' },
            { output_type: 'execute_result', data: { 'text/plain': '42' }, metadata: {} },
          ],
          executionCount: 1,
          durationMs: 50,
        })
        return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
      })
      mockStop.mockResolvedValue(undefined)

      await action(HELLO_WORLD_FILE, {})

      // Should print outputs and blank line (in non-JSON mode)
      const output = getOutput(consoleLogSpy)
      expect(output).toContain('✓')
      expect(output).toContain('42')
    })

    describe('streaming output via onOutput', () => {
      it('passes onOutput callback to engine.runProject', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, {})

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            onOutput: expect.any(Function),
          })
        )
      })

      it('renders output immediately via onOutput in non-machine mode', async () => {
        const output = { output_type: 'stream', name: 'stdout', text: 'Hello World' } as const
        setupStreamingRun({
          streamedOutputs: [output],
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, {})

        // Output should include the streamed text and the status
        const stdoutOutput = stdoutWriteSpy.mock.calls.map(call => call.join('')).join('')
        expect(stdoutOutput).toContain('Hello World')
        const allOutput = getOutput(consoleLogSpy)
        expect(allOutput).toContain('✓')
      })

      it('does not render output via onOutput in machine output mode', async () => {
        const output = { output_type: 'stream', name: 'stdout', text: 'Hello World' } as const
        setupStreamingRun({
          streamedOutputs: [output],
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [output],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const stdoutOutput = stdoutWriteSpy.mock.calls.map(call => call.join('')).join('')
        expect(stdoutOutput).not.toContain('Hello World')

        // JSON output should still include outputs in the blocks array
        const allOutput = getOutput(consoleLogSpy)
        const parsed = JSON.parse(allOutput)
        expect(parsed.blocks[0].outputs).toHaveLength(1)
        expect(parsed.blocks[0].outputs[0].text).toBe('Hello World')
      })

      it('prints newline before first streamed output to separate from block label', async () => {
        const outputs = [
          { output_type: 'stream', name: 'stdout', text: 'line 1' },
          { output_type: 'stream', name: 'stdout', text: 'line 2' },
        ] as const
        setupStreamingRun({
          streamedOutputs: [...outputs],
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [...outputs],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, {})

        // The block label is written via process.stdout.write, then a newline via console.log
        // before the first output. Verify the sequence: after the "Server ready" log message,
        // the next call should be the newline (empty string) to end the block label line.
        const logCalls = getLogCalls(consoleLogSpy)
        const serverReadyIdx = logCalls.findIndex((line: string) => line.includes('Server ready'))
        expect(serverReadyIdx).toBeGreaterThanOrEqual(0)
        // Next call after "Server ready" should be the newline before first streamed output
        expect(logCalls[serverReadyIdx + 1]).toBe('')
      })

      it('keeps status on same line as label for blocks with no output', async () => {
        setupStreamingRun({
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, {})

        // For blocks with no output, ✓ should be directly after the label (on same line)
        // The first console.log call after "Server ready" should contain ✓ (not an empty newline)
        const logCalls = getLogCalls(consoleLogSpy)
        const serverReadyIdx = logCalls.findIndex((line: string) => line.includes('Server ready'))
        expect(serverReadyIdx).toBeGreaterThanOrEqual(0)
        expect(logCalls[serverReadyIdx + 1]).toContain('✓')
      })

      it('adds blank line after blocks that had streamed output', async () => {
        const output = { output_type: 'stream', name: 'stdout', text: 'output' } as const
        setupStreamingRun({
          streamedOutputs: [output],
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [output],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, {})

        // Should have a blank line after the ✓ status for readability
        const logCalls = getLogCalls(consoleLogSpy)
        const checkIdx = logCalls.findIndex((line: string) => line.includes('✓'))
        expect(checkIdx).toBeGreaterThanOrEqual(0)
        // Next call after ✓ should be blank line
        expect(logCalls[checkIdx + 1]).toBe('')
      })

      it('does not add blank line after blocks with no output', async () => {
        setupStreamingRun({
          result: {
            blockId: TEST_BLOCK.id,
            blockType: TEST_BLOCK.type,
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          },
        })

        await action(HELLO_WORLD_FILE, {})

        // The console.log calls between ✓ and the summary separator should not have a blank line
        const logCalls = getLogCalls(consoleLogSpy)
        const checkIdx = logCalls.findIndex((line: string) => line.includes('✓'))
        expect(checkIdx).toBeGreaterThanOrEqual(0)
        // Next call should NOT be a blank line — it should be the separator or summary
        expect(logCalls[checkIdx + 1]).not.toBe('')
      })
    })

    it('calls program.error for non-existent file', async () => {
      await expect(action('non-existent-file.deepnote', {})).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('not found')
    })

    it('calls program.error when engine.start fails', async () => {
      setupStartFailure('Connection refused')

      await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Failed to start server')
      expect(errorArg).toContain('Connection refused')
      // A generic failure no longer gets the blanket install hint; the runtime names the real cause.
      expect(errorArg).not.toContain('pip install')
    })

    it('prints the runtime hint when the toolkit server names the cause', async () => {
      setupStartFailure(
        new ServerLaunchError('deepnote-toolkit is not installed for python', {
          hint: 'pip install "deepnote-toolkit[server]"',
        })
      )

      await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('deepnote-toolkit is not installed for python')
      expect(errorArg).toContain('pip install "deepnote-toolkit[server]"')
    })

    it('passes --startup-timeout and --block-timeout to the engine in milliseconds', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, { startupTimeout: 60, blockTimeout: 300 })

      expect(mockConstructor).toHaveBeenCalledWith({
        pythonEnv: 'python',
        workingDirectory: expect.stringContaining('examples'),
        serverStartupTimeoutMs: 60_000,
        kernelStartupTimeoutMs: 60_000,
        blockTimeoutMs: 300_000,
      })
    })

    it('forwards the toolkit server log to the debug output only with --debug', async () => {
      setupSuccessfulRun()
      setOutputConfig({ debug: true })
      try {
        await action(HELLO_WORLD_FILE, {})

        const config = mockConstructor.mock.calls[0][0] as { onServerLog?: (stream: string, chunk: string) => void }
        expect(typeof config.onServerLog).toBe('function')
        config.onServerLog?.('stderr', 'line one\n\nline two\n')
      } finally {
        setOutputConfig({ debug: false })
      }

      const logged = consoleErrorSpy.mock.calls.map(call => call.join(' ')).join('\n')
      expect(logged).toContain('[server stderr] line one')
      expect(logged).toContain('[server stderr] line two')

      setupSuccessfulRun()
      await action(HELLO_WORLD_FILE, {})
      expect(mockConstructor.mock.calls[1][0]).not.toHaveProperty('onServerLog')
    })

    it('prints the hint of a runtime failure that stopped the run', async () => {
      setupStreamingRun({
        result: {
          ...TEST_BLOCK_RESULT_BASE,
          success: false,
          error: new KernelDiedError('The kernel died.', { hint: 'Check the block for large allocations.' }),
          failureCategory: 'kernel-died',
        } as unknown as MockBlockExecutionResult,
      })

      await action(HELLO_WORLD_FILE, {})

      const logged = getOutput(consoleLogSpy)
      expect(logged).toContain('Hint: Check the block for large allocations.')
    })

    it('calls engine.stop even when engine.start fails', async () => {
      setupStartFailure('Connection refused')

      await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

      expect(mockStop).toHaveBeenCalledTimes(1)
    })

    it('calls program.error when runFile throws', async () => {
      setupRunFileFailure('Notebook "X" not found')

      await expect(action(HELLO_WORLD_FILE, { notebook: 'X' })).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Notebook "X" not found')
    })

    it('always calls engine.stop in finally block', async () => {
      setupRunFileFailure('Some error')

      await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

      expect(mockStop).toHaveBeenCalledTimes(1)
    })

    describe('--top flag', () => {
      const mockMetrics = {
        rss: 104857600, // 100MB
        limits: { memory: { rss: 0 } },
        cpu_percent: 25.5,
        cpu_count: 8,
      }

      beforeEach(() => {
        mockServerPort = 8888
      })

      it('does not fetch metrics when --top is not set', async () => {
        setupSuccessfulRun()
        const fetchSpy = vi.spyOn(global, 'fetch')

        await action(HELLO_WORLD_FILE, {})

        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
      })

      it('fetches and displays initial metrics when --top is set', async () => {
        setupSuccessfulRun()
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(mockMetrics),
          })
        )

        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('CPU:')
        expect(output).toContain('Memory:')
        expect(output).toContain('100MB')
      })

      it('sends the server token with the initial, polled and final metrics requests', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
        const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 404 })
        vi.stubGlobal('fetch', fetchSpy)
        setupSuccessfulRun()
        mockRunProject.mockImplementation(async () => {
          await vi.advanceTimersByTimeAsync(2000)
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })

        try {
          await action(HELLO_WORLD_FILE, { top: true })
        } finally {
          vi.useRealTimers()
        }

        const authenticated = [
          expect.anything(),
          expect.objectContaining({ headers: { Authorization: 'token server-token' } }),
        ]
        expect(fetchSpy.mock.calls).toEqual([authenticated, authenticated, authenticated])
      })

      it('displays final resource usage in summary when --top is set', async () => {
        setupSuccessfulRun()
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(mockMetrics),
          })
        )

        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Final resource usage:')
      })

      it('does not show metrics when --json is set even with --top', async () => {
        setupSuccessfulRun()
        const fetchSpy = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(mockMetrics),
        })
        vi.stubGlobal('fetch', fetchSpy)

        await action(HELLO_WORLD_FILE, { top: true, output: 'json' })

        // Should not fetch metrics in JSON mode
        expect(fetchSpy).not.toHaveBeenCalled()
      })

      it('handles fetch failure gracefully', async () => {
        setupSuccessfulRun()
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Connection refused')))

        // Should not throw, just skip metrics display
        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        // Should still complete successfully
        expect(output).toContain('Done')
      })

      it('handles non-ok response gracefully', async () => {
        setupSuccessfulRun()
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: false,
            status: 404,
          })
        )

        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Done')
      })

      it('displays memory with limit when limit is set', async () => {
        setupSuccessfulRun()
        const metricsWithLimit = {
          rss: 536870912, // 512MB
          limits: { memory: { rss: 1073741824 } }, // 1GB limit
          cpu_percent: 50.0,
          cpu_count: 4,
        }
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(metricsWithLimit),
          })
        )

        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('512MB')
        expect(output).toContain('1.0GB')
      })

      it('formats large memory values in GB', async () => {
        setupSuccessfulRun()
        const metricsWithGB = {
          rss: 2147483648, // 2GB
          limits: { memory: { rss: 0 } },
          cpu_percent: 10.0,
          cpu_count: 4,
        }
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(metricsWithGB),
          })
        )

        await action(HELLO_WORLD_FILE, { top: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('2.0GB')
      })

      it('does not show metrics when serverPort is null', async () => {
        mockServerPort = null
        setupSuccessfulRun()
        const fetchSpy = vi.fn()
        vi.stubGlobal('fetch', fetchSpy)

        await action(HELLO_WORLD_FILE, { top: true })

        expect(fetchSpy).not.toHaveBeenCalled()
      })
    })

    describe('--profile flag', () => {
      const mockMetrics = {
        rss: 104857600, // 100MB
        limits: { memory: { rss: 0 } },
        cpu_percent: 25.5,
        cpu_count: 8,
      }

      beforeEach(() => {
        mockServerPort = 8888
      })

      it('does not fetch metrics when --profile is not set', async () => {
        setupSuccessfulRun()
        const fetchSpy = vi.spyOn(global, 'fetch')

        await action(HELLO_WORLD_FILE, {})

        expect(fetchSpy).not.toHaveBeenCalled()
        fetchSpy.mockRestore()
      })

      it('fetches metrics before and after each block with the server token when --profile is set', async () => {
        const fetchSpy = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(mockMetrics),
        })
        vi.stubGlobal('fetch', fetchSpy)

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { profile: true })

        // Should fetch metrics twice per block (before and after)
        const authenticated = [
          expect.anything(),
          expect.objectContaining({ headers: { Authorization: 'token server-token' } }),
        ]
        expect(fetchSpy.mock.calls).toEqual([authenticated, authenticated])
      })

      it('displays memory delta in block output when --profile is set', async () => {
        // Set up with memory change
        const metricsSequence = [
          { rss: 52428800, limits: { memory: { rss: 0 } }, cpu_percent: 10, cpu_count: 4 }, // 50MB before
          { rss: 157286400, limits: { memory: { rss: 0 } }, cpu_percent: 20, cpu_count: 4 }, // 150MB after (+100MB)
        ]
        let callCount = 0
        vi.stubGlobal(
          'fetch',
          vi.fn().mockImplementation(() => ({
            ok: true,
            json: () => Promise.resolve(metricsSequence[callCount++ % metricsSequence.length]),
          }))
        )

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { profile: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('+100MB')
      })

      it('displays profile summary when --profile is set', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(mockMetrics),
          })
        )

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { profile: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Profile Summary:')
      })

      it('does not show profile when --json is set even with --profile', async () => {
        const fetchSpy = vi.fn().mockResolvedValue({
          ok: true,
          json: () => Promise.resolve(mockMetrics),
        })
        vi.stubGlobal('fetch', fetchSpy)
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, { profile: true, output: 'json' })

        // Should not fetch metrics in JSON mode
        expect(fetchSpy).not.toHaveBeenCalled()
      })

      it('handles fetch failure gracefully during profiling', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Connection refused')))

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        // Should not throw, just skip profiling data
        await action(HELLO_WORLD_FILE, { profile: true })

        const output = getOutput(consoleLogSpy)
        // Should still complete successfully
        expect(output).toContain('Done')
      })

      it('does not profile when serverPort is null', async () => {
        mockServerPort = null

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        const fetchSpy = vi.fn()
        vi.stubGlobal('fetch', fetchSpy)

        await action(HELLO_WORLD_FILE, { profile: true })

        expect(fetchSpy).not.toHaveBeenCalled()
      })

      it('can use --top and --profile together', async () => {
        vi.stubGlobal(
          'fetch',
          vi.fn().mockResolvedValue({
            ok: true,
            json: () => Promise.resolve(mockMetrics),
          })
        )

        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(
            { id: 'block-1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
            0,
            1
          )
          await options?.onBlockDone?.({
            blockId: 'block-1',
            blockType: 'code',
            success: true,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { top: true, profile: true })

        const output = getOutput(consoleLogSpy)
        // Should show both --top output and profile summary
        expect(output).toContain('Final resource usage:')
        expect(output).toContain('Profile Summary:')
      })
    })

    describe('-o json output mode', () => {
      it('outputs JSON for successful run', async () => {
        setupSuccessfulRun({ totalBlocks: 2, executedBlocks: 2, failedBlocks: 0, totalDurationMs: 150 })

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(true)
        expect(parsed.executedBlocks).toBe(2)
        expect(parsed.totalBlocks).toBe(2)
        expect(parsed.failedBlocks).toBe(0)
        expect(parsed.totalDurationMs).toBe(150)
        expect(parsed.path).toContain('1_hello_world.deepnote')
      })

      it('outputs JSON with blocks array for successful run', async () => {
        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          options?.onBlockStart?.({ id: 'b1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} }, 0, 1)
          options?.onBlockDone?.({
            blockId: 'b1',
            blockType: 'code',
            success: true,
            outputs: [{ output_type: 'stream', name: 'stdout', text: 'hello' }],
            executionCount: 1,
            durationMs: 50,
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 0, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.blocks).toHaveLength(1)
        expect(parsed.blocks[0].id).toBe('b1')
        expect(parsed.blocks[0].type).toBe('code')
        expect(parsed.blocks[0].success).toBe(true)
        expect(parsed.blocks[0].durationMs).toBe(50)
        expect(parsed.blocks[0].outputs).toHaveLength(1)
      })

      it('outputs JSON with failure info when blocks fail', async () => {
        mockStart.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          options?.onBlockStart?.({ id: 'b1', type: 'code', blockGroup: 'g1', sortingKey: 'a0', metadata: {} }, 0, 1)
          options?.onBlockDone?.({
            blockId: 'b1',
            blockType: 'code',
            success: false,
            outputs: [],
            executionCount: 1,
            durationMs: 50,
            error: new Error('SyntaxError: invalid syntax'),
          })
          return { totalBlocks: 1, executedBlocks: 1, failedBlocks: 1, totalDurationMs: 50 }
        })
        mockStop.mockResolvedValue(undefined)

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(false)
        expect(parsed.failedBlocks).toBe(1)
        expect(parsed.blocks[0].success).toBe(false)
        expect(parsed.blocks[0].error).toContain('SyntaxError')
        expect(process.exitCode).toBe(1)
      })

      it('outputs JSON error for file not found', async () => {
        await action('non-existent.deepnote', { output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(false)
        expect(parsed.error).toContain('not found')
        expect(process.exitCode).toBe(2) // InvalidUsage for FileResolutionError
      })

      it('outputs JSON error when engine.start fails', async () => {
        setupStartFailure('Connection refused')

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(false)
        expect(parsed.error).toContain('Failed to start server')
        expect(parsed).not.toHaveProperty('failureCategory')
        expect(process.exitCode).toBe(1)
      })

      it('outputs the failure category and hint when the runtime cannot start', async () => {
        setupStartFailure(
          new ServerLaunchError('Server failed to start within 1000ms', { hint: 'Raise the startup timeout.' })
        )

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const parsed = JSON.parse(getOutput(consoleLogSpy))
        expect(parsed).toMatchObject({ success: false, failureCategory: 'server-launch' })
        // The runtime's remedy comes first; the interpreter hint follows because only a bare python was available.
        expect(parsed.hint).toMatch(/^Raise the startup timeout\./)
        expect(parsed.hint).toContain('DEEPNOTE_PYTHON')
        expect(parsed.error).toContain('Server failed to start within 1000ms')
        expect(process.exitCode).toBe(1)
      })

      it('outputs the failure category of the block that stopped the run', async () => {
        mockStart.mockResolvedValue(undefined)
        mockStop.mockResolvedValue(undefined)
        mockRunProject.mockImplementation(async (_file, options) => {
          await options?.onBlockStart?.(TEST_BLOCK, 0, 2)
          await options?.onBlockDone?.({
            ...TEST_BLOCK_RESULT_BASE,
            success: false,
            error: new ExecutionTimeoutError('Block execution exceeded 2000ms and was interrupted.', {
              hint: 'Raise the block timeout if the block legitimately needs longer.',
            }),
            failureCategory: 'execution-timeout',
          })
          return {
            totalBlocks: 2,
            executedBlocks: 1,
            failedBlocks: 1,
            totalDurationMs: 2000,
            failureCategory: 'execution-timeout',
          }
        })

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const parsed = JSON.parse(getOutput(consoleLogSpy))
        expect(parsed).toMatchObject({
          success: false,
          failureCategory: 'execution-timeout',
          hint: 'Raise the block timeout if the block legitimately needs longer.',
        })
        expect(parsed.blocks[0].failureCategory).toBe('execution-timeout')
        expect(parsed.blocks[0].error).toContain('exceeded 2000ms')
        expect(process.exitCode).toBe(1)
      })

      it('omits failureCategory from the blocks of a successful run', async () => {
        setupStreamingRun({ result: { ...TEST_BLOCK_RESULT_BASE, success: true } })

        await action(HELLO_WORLD_FILE, { output: 'json' })

        const parsed = JSON.parse(getOutput(consoleLogSpy))
        expect(parsed.success).toBe(true)
        expect(parsed.blocks[0]).not.toHaveProperty('failureCategory')
      })
    })

    describe('-o toon option', () => {
      it('outputs TOON result on success', async () => {
        setupSuccessfulRun({ totalBlocks: 2, executedBlocks: 2, failedBlocks: 0, totalDurationMs: 200 })

        await action(HELLO_WORLD_FILE, { output: 'toon' })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('success: true')
        expect(output).toContain('executedBlocks: 2')
        expect(output).toContain('totalBlocks: 2')
        expect(output).toContain('failedBlocks: 0')
      })

      it('outputs TOON error for non-existent file', async () => {
        await action('non-existent-file.deepnote', { output: 'toon' })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('success: false')
        expect(output).toContain('error:')
        expect(output).toContain('not found')
        expect(process.exitCode).toBe(2) // InvalidUsage
      })

      it('suppresses interactive output with -o toon', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, { output: 'toon' })

        const output = getOutput(consoleLogSpy)
        // Should NOT contain the interactive messages
        expect(output).not.toContain('Parsing')
        expect(output).not.toContain('Starting deepnote-toolkit')
        expect(output).not.toContain('Done. Executed')
      })
    })

    describe('cleanup failure handling', () => {
      it('logs note when cleanup also fails after start failure', async () => {
        mockStart.mockRejectedValue(new Error('Start failed'))
        mockStop.mockRejectedValue(new Error('Stop also failed'))

        await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

        const errorOutput = consoleErrorSpy.mock.calls.map(call => call.join(' ')).join('\n')
        expect(errorOutput).toContain('cleanup also failed')
        expect(errorOutput).toContain('Stop also failed')
      })

      it('does not log cleanup note when cleanup succeeds after start failure', async () => {
        mockStart.mockRejectedValue(new Error('Start failed'))
        mockStop.mockResolvedValue(undefined)

        await expect(action(HELLO_WORLD_FILE, {})).rejects.toThrow('program.error called')

        const errorOutput = consoleErrorSpy.mock.calls.map(call => call.join(' ')).join('\n')
        expect(errorOutput).not.toContain('cleanup also failed')
      })
    })

    describe('exit codes', () => {
      it('sets exit code 0 for successful run', async () => {
        setupSuccessfulRun({ failedBlocks: 0 })

        await action(HELLO_WORLD_FILE, {})

        expect(process.exitCode).toBe(0)
      })

      it('sets exit code 1 for failed blocks', async () => {
        setupSuccessfulRun({ failedBlocks: 1 })

        await action(HELLO_WORLD_FILE, {})

        expect(process.exitCode).toBe(1)
      })

      it('sets exit code 2 for file not found (InvalidUsage)', async () => {
        await action('non-existent.deepnote', { output: 'json' })

        expect(process.exitCode).toBe(2)
      })

      it('sets exit code 0 for project with no executable blocks', async () => {
        setupSuccessfulRun({ totalBlocks: 0, executedBlocks: 0, failedBlocks: 0, totalDurationMs: 0 })

        await action(HELLO_WORLD_FILE, {})

        expect(process.exitCode).toBe(0)
      })

      it('sets exit code 2 for MissingInputError', async () => {
        // Mock getBlockDependencies to return that a code block (sortingKey: a1)
        // uses input_textarea (defined at sortingKey: a2), triggering MissingInputError
        mockGetBlockDependencies.mockResolvedValue([
          {
            id: '2665e1a332df6436b0ce30d662bfe1f1', // code block in "1. Text blocks" at sortingKey: a1
            usedVariables: ['input_textarea'], // input block at sortingKey: a2
            definedVariables: [],
            imports: [],
            importedModules: [],
            builtins: [],
          },
        ])

        await action(BLOCKS_FILE, { output: 'json' })

        expect(process.exitCode).toBe(2)
      })
    })

    describe('validateRequirements', () => {
      it('gracefully handles AST analysis failure', async () => {
        // Mock getBlockDependencies to throw an error
        mockGetBlockDependencies.mockRejectedValue(new Error('AST analysis failed'))
        setupSuccessfulRun()

        // Should continue without throwing (validation skipped)
        await action(HELLO_WORLD_FILE, {})

        expect(programErrorSpy).not.toHaveBeenCalled()
        expect(mockStart).toHaveBeenCalled()
      })

      it('runs validation even when inputs are provided', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { input: ['input_text=hello'] })

        // Validation was called (getBlockDependencies was invoked)
        expect(mockGetBlockDependencies).toHaveBeenCalled()
        expect(mockStart).toHaveBeenCalled()
      })

      it('respects notebook filter during validation', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { notebook: '1. Text blocks' })

        // Should still validate but with filtered notebooks
        expect(mockGetBlockDependencies).toHaveBeenCalled()
      })
    })

    describe('validateRequirements - missing integrations', () => {
      it('throws MissingIntegrationError for SQL blocks without integration config', async () => {
        mockGetBlockDependencies.mockResolvedValue([])

        // INTEGRATIONS_FILE has SQL block with integration 100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d
        await expect(action(INTEGRATIONS_FILE, {})).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalled()
        const errorArg = programErrorSpy.mock.calls[0][0]
        expect(errorArg).toContain('Missing database integration')
        expect(errorArg).toContain('100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d')
      })

      it('sets exit code 2 for missing integration (-o json mode)', async () => {
        mockGetBlockDependencies.mockResolvedValue([])

        await action(INTEGRATIONS_FILE, { output: 'json' })

        expect(process.exitCode).toBe(2)
        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(false)
        expect(parsed.error).toContain('Missing database integration')
      })

      it('succeeds when integration is configured in integrations file', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()

        // Mock the integrations file to return the required integration
        const integrationId = '100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d'
        const mockIntegration = {
          id: integrationId,
          name: 'Test PostgreSQL',
          type: 'pgsql',
          metadata: {
            host: 'localhost',
            port: '5432',
            database: 'test-database',
            user: 'test-user',
            password: 'test-password',
          },
        }
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [mockIntegration],
          issues: [],
        })

        await action(INTEGRATIONS_FILE, {})
        expect(programErrorSpy).not.toHaveBeenCalled()
        expect(mockStart).toHaveBeenCalled()
      })

      it('tells the resolver not to refresh under --dry-run, so it never contacts Google', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })

        await action(INTEGRATIONS_FILE, { dryRun: true })

        expect(mockInjectIntegrationEnvVarsAndCheckCredentials).toHaveBeenCalledWith(
          expect.any(Array),
          expect.any(String),
          expect.any(Array),
          {
            refreshFederatedTokens: false,
          }
        )
        expect(mockStart).not.toHaveBeenCalled()
      })

      it('fails an unauthenticated federated integration before the engine is ever constructed', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })
        mockInjectIntegrationEnvVarsAndCheckCredentials.mockRejectedValue(
          new IntegrationAuthenticationError(
            `Integration "${REQUIRED_INTEGRATION_ID}" is not authenticated. Run \`deepnote integrations auth ${REQUIRED_INTEGRATION_ID}\`.`
          )
        )

        await expect(action(INTEGRATIONS_FILE, {})).rejects.toThrow('program.error called')

        expect(mockConstructor).not.toHaveBeenCalled()
        expect(mockStart).not.toHaveBeenCalled()
        expect(mockRunProject).not.toHaveBeenCalled()
        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('deepnote integrations auth'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      function federatedBigQueryIntegration() {
        return {
          id: REQUIRED_INTEGRATION_ID,
          name: 'Federated BigQuery',
          type: 'big-query',
          metadata: {
            authMethod: 'google-oauth',
            project: 'my-gcp-project',
            clientId: 'client-id',
            clientSecret: 'client-secret',
          },
        }
      }

      it('gates only the integrations the executing blocks reference, scoped by --block', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })
        mockGetUpstreamBlocks.mockResolvedValue({
          status: 'success',
          blocksToExecuteWithDeps: [],
          newlyComputedBlocksContentDeps: [],
        })

        await action(INTEGRATIONS_FILE, { block: INTEGRATIONS_FILE_SQL_BLOCK_ID })

        expect(mockInjectIntegrationEnvVarsAndCheckCredentials.mock.calls[0][2]).toEqual([REQUIRED_INTEGRATION_ID])
      })

      it('demands no credentials for an integration a --block run never touches', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })
        mockGetUpstreamBlocks.mockResolvedValue({
          status: 'success',
          blocksToExecuteWithDeps: [],
          newlyComputedBlocksContentDeps: [],
        })

        await action(INTEGRATIONS_FILE, { block: INTEGRATIONS_FILE_CODE_BLOCK_ID })

        expect(mockInjectIntegrationEnvVarsAndCheckCredentials.mock.calls[0][2]).toEqual([])
      })

      it('gates the integration of an upstream SQL block that --block pulls in', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })
        const blocks = parseDeepnoteFixture(INTEGRATIONS_FILE).project.notebooks[0]?.blocks ?? []
        mockGetUpstreamBlocks.mockResolvedValue({
          status: 'success',
          blocksToExecuteWithDeps: blocks.filter(block =>
            [INTEGRATIONS_FILE_SQL_BLOCK_ID, INTEGRATIONS_FILE_CODE_BLOCK_ID].includes(block.id)
          ),
          newlyComputedBlocksContentDeps: [],
        })

        await action(INTEGRATIONS_FILE, { block: INTEGRATIONS_FILE_CODE_BLOCK_ID })

        expect(mockInjectIntegrationEnvVarsAndCheckCredentials.mock.calls[0][2]).toEqual([REQUIRED_INTEGRATION_ID])
      })

      it('does not report a federated BigQuery integration as missing in --context output', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        setupSuccessfulRun()
        mockParseIntegrationsFile.mockResolvedValue({ integrations: [federatedBigQueryIntegration()], issues: [] })

        await action(INTEGRATIONS_FILE, { output: 'json', context: true })

        const parsed = JSON.parse(getOutput(consoleLogSpy))
        const codes = (parsed.project?.issues?.details ?? []).map((issue: { code: string }) => issue.code)
        expect(codes).not.toContain('missing-integration')
      })
    })

    describe('--token flag (API integrations)', () => {
      // Helper to create mock API integrations (same pattern as integrations.test.ts)
      function createMockApiIntegration(overrides: Partial<ApiIntegration> = {}): ApiIntegration {
        return {
          id: 'api-integration-id',
          name: 'API Database',
          type: 'pgsql',
          metadata: {
            host: 'api-host.example.com',
            database: 'api-database',
            user: 'api-user',
            password: 'api-secret',
          },
          is_public: false,
          created_at: '2024-01-01T00:00:00Z',
          updated_at: '2024-01-01T00:00:00Z',
          federated_auth_method: null,
          ...overrides,
        }
      }

      it('fetches only the required integration IDs from the API', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        expect(mockFetchIntegrations).toHaveBeenCalledWith(DEFAULT_API_URL, 'my-token', [REQUIRED_INTEGRATION_ID])
      })

      it('does not fetch when notebook has no SQL blocks requiring external integrations', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, { token: 'my-token' })

        expect(mockFetchIntegrations).not.toHaveBeenCalled()
      })

      it('uses DEEPNOTE_TOKEN env var as fallback when no --token flag', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        vi.stubEnv(DEEPNOTE_TOKEN_ENV, 'env-token')
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, {})

        expect(mockFetchIntegrations).toHaveBeenCalledWith(DEFAULT_API_URL, 'env-token', [REQUIRED_INTEGRATION_ID])
      })

      it('prefers --token flag over DEEPNOTE_TOKEN env var', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        vi.stubEnv(DEEPNOTE_TOKEN_ENV, 'env-token')
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, { token: 'flag-token' })

        expect(mockFetchIntegrations).toHaveBeenCalledWith(DEFAULT_API_URL, 'flag-token', [REQUIRED_INTEGRATION_ID])
      })

      it('does not fetch when no token is available', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        vi.stubEnv(DEEPNOTE_TOKEN_ENV, '')

        // Use a file that requires integrations — the missing token should be
        // the reason the fetch is skipped, not the absence of SQL blocks
        await expect(action(INTEGRATIONS_FILE, {})).rejects.toThrow()

        expect(mockFetchIntegrations).not.toHaveBeenCalled()
      })

      it('uses custom --url for API calls', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, { token: 'my-token', url: 'https://custom-api.example.com' })

        expect(mockFetchIntegrations).toHaveBeenCalledWith('https://custom-api.example.com', 'my-token', [
          REQUIRED_INTEGRATION_ID,
        ])
      })

      it('merges API integrations with local ones', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        // Local has an integration with a different ID than the one required by the SQL block
        const localIntegration = {
          id: 'local-only-id',
          name: 'Local DB',
          type: 'pgsql' as const,
          metadata: { host: 'local.example.com', database: 'local-db', user: 'local-user', password: 'local-password' },
        } satisfies DatabaseIntegrationConfig
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [localIntegration],
          issues: [],
        })

        // API provides the integration required by the SQL block
        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({
            id: REQUIRED_INTEGRATION_ID,
            name: 'API DB',
            metadata: { host: 'api.example.com', database: 'api-db', user: 'api-user', password: 'api-password' },
          }),
        ])

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        // API was called for the required integration (not covered locally)
        expect(mockFetchIntegrations).toHaveBeenCalledWith(DEFAULT_API_URL, 'my-token', [REQUIRED_INTEGRATION_ID])

        // Both local and API integrations should be passed to env var injection
        expect(mockInjectIntegrationEnvVarsAndCheckCredentials).toHaveBeenCalledWith(
          expect.arrayContaining([
            expect.objectContaining({ id: 'local-only-id', name: 'Local DB' }),
            expect.objectContaining({ id: REQUIRED_INTEGRATION_ID, name: 'API DB' }),
          ]),
          expect.any(String),
          expect.any(Array),
          { refreshFederatedTokens: true }
        )

        expect(mockStart).toHaveBeenCalled()
      })

      it('skips API fetch when required integration is already configured locally', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        // Local has integration with the same ID that the INTEGRATIONS_FILE SQL block requires
        const localIntegration = {
          id: REQUIRED_INTEGRATION_ID,
          name: 'Local Override',
          type: 'pgsql' as const,
          metadata: { host: 'local.example.com', database: 'local-db', user: 'local-user', password: 'local-secret' },
        }
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [localIntegration],
          issues: [],
        })

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        // The local integration already covers the required ID, so API should NOT be called
        expect(mockFetchIntegrations).not.toHaveBeenCalled()

        // Verify only the local integration was passed to env var injection
        expect(mockInjectIntegrationEnvVarsAndCheckCredentials).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              id: REQUIRED_INTEGRATION_ID,
              name: 'Local Override',
              metadata: expect.objectContaining({ host: 'local.example.com' }),
            }),
          ],
          expect.any(String),
          expect.any(Array),
          { refreshFederatedTokens: true }
        )

        expect(mockStart).toHaveBeenCalled()
      })

      it('works with no local integrations file (API-only)', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        // No local integrations
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [],
          issues: [],
        })

        // API returns the required integration for the INTEGRATIONS_FILE SQL block
        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({
            id: REQUIRED_INTEGRATION_ID,
            name: 'Test PostgreSQL',
            metadata: {
              host: 'api-host.example.com',
              database: 'test-database',
              user: 'test-user',
              password: 'test-password',
            },
          }),
        ])

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        // API was called and the integration was passed through to env var injection
        expect(mockFetchIntegrations).toHaveBeenCalled()
        expect(mockInjectIntegrationEnvVarsAndCheckCredentials).toHaveBeenCalledWith(
          [expect.objectContaining({ id: REQUIRED_INTEGRATION_ID, name: 'Test PostgreSQL' })],
          expect.any(String),
          expect.any(Array),
          { refreshFederatedTokens: true }
        )
        expect(programErrorSpy).not.toHaveBeenCalled()
        expect(mockStart).toHaveBeenCalled()
      })

      it('propagates API fetch failure as error', async () => {
        mockFetchIntegrations.mockRejectedValue(new ApiError(401, 'Authentication failed'))

        await expect(action(INTEGRATIONS_FILE, { token: 'bad-token' })).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalled()
        const errorArg = programErrorSpy.mock.calls[0][0]
        expect(errorArg).toContain('Authentication failed')
      })

      it('sets exit code 2 for API auth errors in JSON mode', async () => {
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockRejectedValue(new ApiError(401, 'Authentication failed'))

        await action(INTEGRATIONS_FILE, { token: 'bad-token', output: 'json' })

        expect(process.exitCode).toBe(2)
        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(false)
        expect(parsed.error).toContain('Authentication failed')
      })

      it('dry-run works with API-fetched integrations', async () => {
        mockGetBlockDependencies.mockResolvedValue([])

        // No local integrations
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [],
          issues: [],
        })

        // API returns the required integration
        const integrationId = '100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d'
        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({
            id: integrationId,
            name: 'Test PostgreSQL',
          }),
        ])

        await action(INTEGRATIONS_FILE, { dryRun: true, token: 'my-token' })

        expect(programErrorSpy).not.toHaveBeenCalled()
        // Should not start engine in dry-run
        expect(mockStart).not.toHaveBeenCalled()
        // Should show dry-run output
        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Execution Plan (dry run)')
      })

      it('case-insensitive ID matching when merging local and API integrations', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        // Local integration has the required ID but in uppercase
        const localIntegration = {
          id: REQUIRED_INTEGRATION_ID.toUpperCase(),
          name: 'Local DB',
          type: 'pgsql' as const,
          metadata: { host: 'local.example.com', database: 'local-db', user: 'local-user', password: 'local-password' },
        }
        mockParseIntegrationsFile.mockResolvedValue({
          integrations: [localIntegration],
          issues: [],
        })

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        // Case-insensitive match should skip the API fetch
        expect(mockFetchIntegrations).not.toHaveBeenCalled()

        // Only the local integration should be passed to env var injection
        expect(mockInjectIntegrationEnvVarsAndCheckCredentials).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              id: REQUIRED_INTEGRATION_ID.toUpperCase(),
              name: 'Local DB',
            }),
          ],
          expect.any(String),
          expect.any(Array),
          { refreshFederatedTokens: true }
        )

        expect(mockStart).toHaveBeenCalled()
      })

      it('suppresses fetch message with -o json', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])
        await action(INTEGRATIONS_FILE, { token: 'my-token', output: 'json' })

        const output = getOutput(consoleLogSpy)
        expect(output).not.toContain('Fetching integrations')
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(true)
      })

      it('suppresses fetch message with -o toon', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, { token: 'my-token', output: 'toon' })

        const output = getOutput(consoleLogSpy)
        expect(output).not.toContain('Fetching integrations')
      })

      it('shows fetch message in interactive mode', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])
        mockFetchIntegrations.mockResolvedValue([createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID })])

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Fetching integrations')
      })

      it('skips invalid API integrations and continues with valid ones', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        // API returns one valid and one invalid integration
        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({
            id: '100eef5b-8ad8-4d35-8e5e-3dfeeb387d4d',
            name: 'Valid DB',
          }),
          {
            id: 'invalid-integration',
            name: 'Invalid',
            type: 'totally-unsupported-type',
            metadata: {},
            is_public: false,
            created_at: '2024-01-01T00:00:00Z',
            updated_at: '2024-01-01T00:00:00Z',
            federated_auth_method: null,
          },
        ])

        // The valid one should satisfy the SQL block requirement
        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        expect(programErrorSpy).not.toHaveBeenCalled()
        expect(mockStart).toHaveBeenCalled()
      })

      it('shows warning for invalid API integrations in interactive mode', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID }),
          {
            id: 'bad-integration',
            name: 'Bad One',
            type: 'totally-unsupported-type',
            metadata: {},
            is_public: false,
            created_at: '2024-01-01T00:00:00Z',
            updated_at: '2024-01-01T00:00:00Z',
            federated_auth_method: null,
          },
        ])

        await action(INTEGRATIONS_FILE, { token: 'my-token' })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Skipping invalid integration')
        expect(output).toContain('bad-integration')
      })

      it('suppresses invalid integration warnings with -o json', async () => {
        setupSuccessfulRun()
        mockGetBlockDependencies.mockResolvedValue([])

        mockFetchIntegrations.mockResolvedValue([
          createMockApiIntegration({ id: REQUIRED_INTEGRATION_ID }),
          {
            id: 'bad-integration',
            name: 'Bad One',
            type: 'totally-unsupported-type',
            metadata: {},
            is_public: false,
            created_at: '2024-01-01T00:00:00Z',
            updated_at: '2024-01-01T00:00:00Z',
            federated_auth_method: null,
          },
        ])

        await action(INTEGRATIONS_FILE, { token: 'my-token', output: 'json' })

        const output = getOutput(consoleLogSpy)
        // Should NOT contain the interactive warning
        expect(output).not.toContain('Skipping invalid integration')
        // Should still succeed
        const parsed = JSON.parse(output)
        expect(parsed.success).toBe(true)
      })
    })

    describe('--input flag', () => {
      it('passes CLI values using each input block value type', async () => {
        setupSuccessfulRun()

        await action(BLOCKS_FILE, {
          input: [
            'input_text=Alice',
            'input_slider=42',
            'input_checkbox=false',
            'input_date_range=["2024-01-01","2024-01-31"]',
          ],
        })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            inputs: {
              input_text: 'Alice',
              input_slider: '42',
              input_checkbox: false,
              input_date_range: ['2024-01-01', '2024-01-31'],
            },
          })
        )
      })

      it('keeps numeric- and boolean-looking text values as strings', async () => {
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { input: ['input_text=true', 'input_textarea=123'] })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            inputs: { input_text: 'true', input_textarea: '123' },
          })
        )
      })

      it('parses true checkbox values', async () => {
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { input: ['input_checkbox=true'] })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({ inputs: { input_checkbox: true } })
        )
      })

      it('accepts JSON arrays for multi-selects and rejects plain strings', async () => {
        setupSuccessfulRun()

        await action(MULTI_SELECT_FILE, { input: ['input_select=["a","b"]'] })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({ inputs: { input_select: ['a', 'b'] } })
        )

        await expect(action(MULTI_SELECT_FILE, { input: ['input_select=not-json'] })).rejects.toThrow(
          'program.error called'
        )

        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('must be an array of strings for input-select'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('handles string values containing equals signs', async () => {
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { input: ['input_text=a=b+c'] })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            inputs: { input_text: 'a=b+c' },
          })
        )
      })

      it('rejects inputs that are not defined by an input block', async () => {
        setupSuccessfulRun()

        await expect(action(HELLO_WORLD_FILE, { input: ['count=42'] })).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('Input "count" is not defined'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('rejects non-boolean checkbox values', async () => {
        setupSuccessfulRun()

        await expect(action(BLOCKS_FILE, { input: ['input_checkbox=0'] })).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('must be a boolean for input-checkbox'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('rejects non-numeric slider strings', async () => {
        setupSuccessfulRun()

        await expect(action(BLOCKS_FILE, { input: ['input_slider=not-a-number'] })).rejects.toThrow(
          'program.error called'
        )

        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('must be a numeric string for input-slider'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('rejects malformed date-range arrays', async () => {
        setupSuccessfulRun()

        await expect(action(BLOCKS_FILE, { input: ['input_date_range=["2024-01-01"]'] })).rejects.toThrow(
          'program.error called'
        )

        expect(programErrorSpy).toHaveBeenCalledWith(
          expect.stringContaining('must be a string or an array of exactly two strings for input-date-range'),
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('throws error for invalid input format (no equals)', async () => {
        await expect(action(HELLO_WORLD_FILE, { input: ['missing-equals'] })).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalledWith(
          'Invalid input format. Expected key=value',
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('throws error for empty key', async () => {
        await expect(action(HELLO_WORLD_FILE, { input: ['=value'] })).rejects.toThrow('program.error called')

        expect(programErrorSpy).toHaveBeenCalledWith(
          'Invalid input: empty key. Expected key=value',
          expect.objectContaining({ exitCode: 2 })
        )
      })

      it('passes empty inputs when no --input flags provided', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, {})

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            inputs: {},
          })
        )
      })

      it('handles empty values', async () => {
        setupSuccessfulRun()

        await action(BLOCKS_FILE, { input: ['input_text='] })

        expect(mockRunProject).toHaveBeenCalledWith(
          expect.any(Object),
          expect.objectContaining({
            inputs: { input_text: '' },
          })
        )
      })
    })

    describe('--list-inputs flag', () => {
      it('lists inputs without running', async () => {
        await action(BLOCKS_FILE, { listInputs: true })

        // Should NOT call runProject
        expect(mockRunProject).not.toHaveBeenCalled()
        expect(mockStart).not.toHaveBeenCalled()

        // Should print input information
        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Input variables')
      })

      it('shows input variable names from the file', async () => {
        await action(BLOCKS_FILE, { listInputs: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('input_text')
        expect(output).toContain('input-text')
      })

      it('shows current values of inputs', async () => {
        await action(BLOCKS_FILE, { listInputs: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Current value')
      })

      it('outputs JSON when -o json option is used', async () => {
        await action(BLOCKS_FILE, { listInputs: true, output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)
        expect(parsed).toHaveProperty('path')
        expect(parsed).toHaveProperty('inputs')
        expect(Array.isArray(parsed.inputs)).toBe(true)
      })

      it('JSON output includes input details', async () => {
        await action(BLOCKS_FILE, { listInputs: true, output: 'json' })

        const output = getOutput(consoleLogSpy)
        const parsed = JSON.parse(output)

        // Guard against empty array
        expect(parsed.inputs.length).toBeGreaterThan(0)

        // Check first input has expected properties
        expect(parsed.inputs[0]).toHaveProperty('variableName')
        expect(parsed.inputs[0]).toHaveProperty('type')
        expect(parsed.inputs[0]).toHaveProperty('currentValue')
        expect(parsed.inputs[0]).toHaveProperty('hasValue')
      })

      it('shows "No input blocks found" for file without inputs', async () => {
        await action(HELLO_WORLD_FILE, { listInputs: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('No input blocks found')
      })

      it('filters by notebook when --notebook is provided', async () => {
        await action(BLOCKS_FILE, { listInputs: true, notebook: '1. Text blocks' })

        const output = getOutput(consoleLogSpy)
        // The "1. Text blocks" notebook has no input blocks
        expect(output).toContain('No input blocks found')
      })

      it('ignores --input when --list-inputs is set', async () => {
        await action(BLOCKS_FILE, { listInputs: true, input: ['foo=bar'] })

        // Should NOT call runProject
        expect(mockRunProject).not.toHaveBeenCalled()
        expect(mockStart).not.toHaveBeenCalled()

        // Should still print input information
        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Input variables')
      })
    })
  })

  describe('MissingInputError', () => {
    it('has correct name', () => {
      const error = new MissingInputError('test', ['var1', 'var2'])
      expect(error.name).toBe('MissingInputError')
    })

    it('stores missing inputs', () => {
      const error = new MissingInputError('test', ['input_date', 'input_name'])
      expect(error.missingInputs).toEqual(['input_date', 'input_name'])
    })

    it('has correct message', () => {
      const error = new MissingInputError('Missing required inputs: x, y', ['x', 'y'])
      expect(error.message).toBe('Missing required inputs: x, y')
    })

    it('is an instance of Error', () => {
      const error = new MissingInputError('test', [])
      expect(error).toBeInstanceOf(Error)
    })
  })

  describe('MissingIntegrationError', () => {
    it('has correct name', () => {
      const error = new MissingIntegrationError('test', ['postgres', 'mysql'])
      expect(error.name).toBe('MissingIntegrationError')
    })

    it('stores missing integrations', () => {
      const error = new MissingIntegrationError('test', ['snowflake', 'bigquery'])
      expect(error.missingIntegrations).toEqual(['snowflake', 'bigquery'])
    })

    it('has correct message', () => {
      const error = new MissingIntegrationError('Missing database integration', ['postgres'])
      expect(error.message).toBe('Missing database integration')
    })

    it('is an instance of Error', () => {
      const error = new MissingIntegrationError('test', [])
      expect(error).toBeInstanceOf(Error)
    })

    it('can store multiple integrations', () => {
      const integrations = ['postgres', 'mysql', 'snowflake', 'bigquery']
      const error = new MissingIntegrationError('Multiple missing', integrations)
      expect(error.missingIntegrations).toHaveLength(4)
      expect(error.missingIntegrations).toEqual(integrations)
    })
  })

  describe('dry-run mode', () => {
    let program: Command
    let action: (
      path: string,
      options: {
        python?: string
        cwd?: string
        notebook?: string
        block?: string
        input?: string[]
        output?: 'json' | 'toon'
        dryRun?: boolean
      }
    ) => Promise<void>
    let consoleLogSpy: Mock
    let programErrorSpy: Mock
    let originalExitCode: typeof process.exitCode

    beforeEach(() => {
      originalExitCode = process.exitCode
      vi.clearAllMocks()

      // Reset getBlockDependencies to return empty by default (no validation errors)
      mockGetBlockDependencies.mockResolvedValue([])
      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [],
        newlyComputedBlocksContentDeps: [],
      })
      mockParseIntegrationsFile.mockResolvedValue({
        integrations: [],
        issues: [],
      })

      program = new Command()
      program.exitOverride()
      action = createRunAction(program)

      consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      programErrorSpy = vi.spyOn(program, 'error').mockImplementation(() => {
        throw new Error('program.error called')
      })
    })

    afterEach(() => {
      consoleLogSpy.mockRestore()
      programErrorSpy.mockRestore()
      process.exitCode = originalExitCode
    })

    it('lists executable blocks with uppercase sortingKeys before lowercase ones, as Deepnote Cloud orders them', async () => {
      const file = parseDeepnoteFixture(HELLO_WORLD_FILE)
      file.project.notebooks[0].blocks = [
        { id: 'listed-second', type: 'code', content: '', blockGroup: 'g1', sortingKey: 'a0', metadata: {} },
        { id: 'not-listed', type: 'text-cell-p', content: 'Prose', blockGroup: 'g2', sortingKey: '0', metadata: {} },
        { id: 'listed-first', type: 'code', content: '', blockGroup: 'g3', sortingKey: 'Z0', metadata: {} },
      ]
      const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'run-test-'))
      const tempFile = join(tempDir, 'mixed-case-keys.deepnote')
      // Not serializeDeepnoteFile: it renumbers sortingKeys by array position, erasing the keys under test.
      fs.writeFileSync(tempFile, stringify(file))

      try {
        await action(tempFile, { dryRun: true, output: 'json' })
      } finally {
        fs.rmSync(tempDir, { recursive: true })
      }

      const jsonOutput = getJsonOutput(consoleLogSpy) as { blocks: Array<{ id: string }> }
      expect(jsonOutput.blocks.map(block => block.id)).toEqual(['listed-first', 'listed-second'])
    })

    it('does not start ExecutionEngine in dry-run mode', async () => {
      await action(HELLO_WORLD_FILE, { dryRun: true })

      expect(mockConstructor).not.toHaveBeenCalled()
      expect(mockStart).not.toHaveBeenCalled()
      expect(mockStop).not.toHaveBeenCalled()
    })

    it('shows execution plan header', async () => {
      await action(HELLO_WORLD_FILE, { dryRun: true })

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('Execution Plan (dry run)')
    })

    it('shows blocks that would be executed', async () => {
      await action(HELLO_WORLD_FILE, { dryRun: true })

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('[1/')
      // Block label shows content preview (first line of code)
      expect(output).toContain('print("Hello world!")')
    })

    it('shows total block count in summary', async () => {
      await action(HELLO_WORLD_FILE, { dryRun: true })

      const output = getOutput(consoleLogSpy)
      expect(output).toMatch(/Total: \d+ block\(s\) would be executed/)
    })

    it('outputs JSON format when -o json is set', async () => {
      await action(HELLO_WORLD_FILE, { dryRun: true, output: 'json' })

      const jsonOutput = getJsonOutput(consoleLogSpy) as {
        dryRun: boolean
        path: string
        totalBlocks: number
        blocks: Array<{ id: string; type: string; label: string; notebook: string }>
      }

      expect(jsonOutput.dryRun).toBe(true)
      expect(jsonOutput.path).toContain('1_hello_world.deepnote')
      expect(jsonOutput.totalBlocks).toBeGreaterThan(0)
      expect(Array.isArray(jsonOutput.blocks)).toBe(true)
      expect(jsonOutput.blocks[0]).toHaveProperty('id')
      expect(jsonOutput.blocks[0]).toHaveProperty('type')
      expect(jsonOutput.blocks[0]).toHaveProperty('label')
      expect(jsonOutput.blocks[0]).toHaveProperty('notebook')
    })

    it('filters by notebook name', async () => {
      await action(BLOCKS_FILE, { dryRun: true, notebook: '1. Text blocks', output: 'json' })

      const jsonOutput = getJsonOutput(consoleLogSpy) as {
        blocks: Array<{ notebook: string }>
      }

      // All blocks should be from the specified notebook
      expect(jsonOutput.blocks.length).toBeGreaterThan(0)
      for (const block of jsonOutput.blocks) {
        expect(block.notebook).toBe('1. Text blocks')
      }
    })

    it('filters by block id', async () => {
      // First get all blocks to find a valid block id
      await action(HELLO_WORLD_FILE, { dryRun: true, output: 'json' })
      const allBlocks = getJsonOutput(consoleLogSpy) as {
        blocks: Array<{ id: string }>
      }
      const targetBlockId = allBlocks.blocks[0].id

      // Clear and run again with block filter
      consoleLogSpy.mockClear()
      await action(HELLO_WORLD_FILE, { dryRun: true, block: targetBlockId, output: 'json' })

      const jsonOutput = getJsonOutput(consoleLogSpy) as {
        blocks: Array<{ id: string }>
      }

      expect(jsonOutput.blocks).toHaveLength(1)
      expect(jsonOutput.blocks[0].id).toBe(targetBlockId)
    })

    it('includes upstream dependencies in dry-run block plan for --block', async () => {
      const fixture = parseDeepnoteFixture(BLOCKS_FILE)
      const notebook = fixture.project.notebooks.find(
        candidate =>
          candidate.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-')).length >= 2
      )
      if (!notebook) {
        throw new Error('Expected notebook with at least two executable blocks in fixture')
      }
      const executableBlocks = notebook.blocks.filter(block => block.type === 'code' || block.type.startsWith('input-'))
      const targetBlockId = executableBlocks[executableBlocks.length - 1]?.id
      const upstreamBlockId = executableBlocks[0]?.id
      if (!targetBlockId || !upstreamBlockId) {
        throw new Error('Expected executable blocks in fixture notebook')
      }

      const upstreamBlock = executableBlocks.find(block => block.id === upstreamBlockId)
      const targetBlock = executableBlocks.find(block => block.id === targetBlockId)
      if (!upstreamBlock || !targetBlock) {
        throw new Error('Expected upstream and target blocks in fixture notebook')
      }

      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [upstreamBlock, targetBlock],
        newlyComputedBlocksContentDeps: [],
      })

      await action(BLOCKS_FILE, { dryRun: true, block: targetBlockId, output: 'json' })

      const jsonOutput = getJsonOutput(consoleLogSpy) as {
        totalBlocks: number
        blocks: Array<{ id: string }>
      }

      expect(jsonOutput.totalBlocks).toBe(2)
      expect(jsonOutput.blocks.map(block => block.id)).toEqual([upstreamBlockId, targetBlockId])
    })

    it('throws error when notebook not found', async () => {
      await expect(action(HELLO_WORLD_FILE, { dryRun: true, notebook: 'NonExistent' })).rejects.toThrow(
        'program.error called'
      )

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Notebook "NonExistent" not found')
    })

    it('throws error when block not found', async () => {
      await expect(action(HELLO_WORLD_FILE, { dryRun: true, block: 'nonexistent-block-id' })).rejects.toThrow(
        'program.error called'
      )

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Block "nonexistent-block-id" not found')
    })

    it('returns JSON error when file not found with -o json', async () => {
      await action('nonexistent.deepnote', { dryRun: true, output: 'json' })

      const jsonOutput = getJsonOutput(consoleLogSpy) as { success: boolean; error: string }
      expect(jsonOutput.success).toBe(false)
      expect(jsonOutput.error).toContain('not found')
    })

    it('throws error for non-existent file without --json flag', async () => {
      await expect(action('nonexistent.deepnote', { dryRun: true })).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('not found')
    })

    it('throws MissingInputError for missing inputs in dry-run mode', async () => {
      mockGetBlockDependencies.mockResolvedValue([
        {
          id: '2665e1a332df6436b0ce30d662bfe1f1', // code block in "1. Text blocks" at sortingKey: a1
          usedVariables: ['input_textarea'], // input block at sortingKey: a2
          definedVariables: [],
          imports: [],
          importedModules: [],
          builtins: [],
        },
      ])

      await expect(action(BLOCKS_FILE, { dryRun: true })).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Missing required inputs')
    })

    it('throws MissingIntegrationError for SQL blocks without env var in dry-run mode', async () => {
      mockGetBlockDependencies.mockResolvedValue([])

      await expect(action(INTEGRATIONS_FILE, { dryRun: true })).rejects.toThrow('program.error called')

      expect(programErrorSpy).toHaveBeenCalled()
      const errorArg = programErrorSpy.mock.calls[0][0]
      expect(errorArg).toContain('Missing database integration')
    })

    it('passes dry-run validation when inputs are provided via --input', async () => {
      mockGetBlockDependencies.mockResolvedValue([
        {
          id: '2665e1a332df6436b0ce30d662bfe1f1',
          usedVariables: ['input_textarea'],
          definedVariables: [],
          imports: [],
          importedModules: [],
          builtins: [],
        },
      ])

      await action(BLOCKS_FILE, { dryRun: true, input: ['input_textarea=test value'] })

      const output = getOutput(consoleLogSpy)
      expect(output).toContain('Execution Plan (dry run)')
    })

    it('returns JSON error for missing inputs in dry-run mode with -o json', async () => {
      mockGetBlockDependencies.mockResolvedValue([
        {
          id: '2665e1a332df6436b0ce30d662bfe1f1',
          usedVariables: ['input_textarea'],
          definedVariables: [],
          imports: [],
          importedModules: [],
          builtins: [],
        },
      ])

      await action(BLOCKS_FILE, { dryRun: true, output: 'json' })

      expect(process.exitCode).toBe(2)
      const jsonOutput = getJsonOutput(consoleLogSpy) as { success: boolean; error: string }
      expect(jsonOutput.success).toBe(false)
      expect(jsonOutput.error).toContain('Missing required inputs')
    })
  })

  describe('multi-format support (integration)', () => {
    let program: Command
    let action: (path: string, options: RunOptions) => Promise<void>
    let consoleLogSpy: Mock
    let consoleErrorSpy: Mock
    let programErrorSpy: Mock

    // Test fixtures for different formats
    const JUPYTER_FILE = join('test-fixtures', 'formats', 'jupyter', 'basic.ipynb')
    const PERCENT_FILE = join('test-fixtures', 'formats', 'percent', 'basic-cells.percent.py')
    const QUARTO_FILE = join('test-fixtures', 'formats', 'quarto', 'basic.qmd')

    beforeEach(() => {
      vi.clearAllMocks()
      mockGetBlockDependencies.mockResolvedValue([])
      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [],
        newlyComputedBlocksContentDeps: [],
      })
      process.exitCode = 0

      program = new Command()
      program.exitOverride()
      action = createRunAction(program)

      consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
      consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      programErrorSpy = vi.spyOn(program, 'error').mockImplementation(() => {
        throw new Error('program.error called')
      })
    })

    afterEach(() => {
      consoleLogSpy.mockRestore()
      consoleErrorSpy.mockRestore()
      programErrorSpy.mockRestore()
      process.exitCode = 0
    })

    describe('Jupyter notebooks (.ipynb)', () => {
      it('converts and runs .ipynb files in dry-run mode', async () => {
        await action(JUPYTER_FILE, { dryRun: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Converting jupyter file')
        expect(output).toContain('Execution Plan (dry run)')
      })

      it('shows converted blocks in dry-run output', async () => {
        await action(JUPYTER_FILE, { dryRun: true })

        const output = getOutput(consoleLogSpy)
        // Should show blocks from the converted notebook
        expect(output).toContain('[1/')
      })

      it('outputs JSON correctly for .ipynb dry-run', async () => {
        await action(JUPYTER_FILE, { dryRun: true, output: 'json' })

        const jsonOutput = getJsonOutput(consoleLogSpy) as {
          dryRun: boolean
          path: string
          totalBlocks: number
        }
        expect(jsonOutput.dryRun).toBe(true)
        expect(jsonOutput.path).toContain('.ipynb')
        expect(jsonOutput.totalBlocks).toBeGreaterThan(0)
      })
    })

    describe('percent format Python files (.py)', () => {
      it('converts and runs percent format .py files in dry-run mode', async () => {
        await action(PERCENT_FILE, { dryRun: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Converting percent file')
        expect(output).toContain('Execution Plan (dry run)')
      })

      it('shows multiple blocks from percent format file', async () => {
        await action(PERCENT_FILE, { dryRun: true })

        const output = getOutput(consoleLogSpy)
        // basic-cells.percent.py has 3 cells
        expect(output).toContain('[1/')
        expect(output).toContain('[2/')
        expect(output).toContain('[3/')
      })
    })

    describe('Quarto documents (.qmd)', () => {
      it('converts and runs .qmd files in dry-run mode', async () => {
        await action(QUARTO_FILE, { dryRun: true })

        const output = getOutput(consoleLogSpy)
        expect(output).toContain('Converting quarto file')
        expect(output).toContain('Execution Plan (dry run)')
      })
    })

    describe('error handling for unsupported formats', () => {
      it('throws error for .json files with helpful message', async () => {
        await expect(action('package.json', { dryRun: true })).rejects.toThrow('program.error called')

        const errorArg = programErrorSpy.mock.calls[0][0]
        expect(errorArg).toContain('Unsupported file type')
        expect(errorArg).toContain('.json')
      })

      it('throws error for plain .py files without cell markers', async () => {
        // Create a real temp .py file with plain Python code (no cell markers)
        const tempDir = fs.mkdtempSync(join(os.tmpdir(), 'run-test-'))
        const tempFile = join(tempDir, 'plain-script.py')
        fs.writeFileSync(tempFile, 'print("hello world")\nx = 1 + 2\n')

        try {
          await expect(action(tempFile, { dryRun: true })).rejects.toThrow('program.error called')

          const errorArg = programErrorSpy.mock.calls[0][0]
          // Should fail with format validation error, not "file not found"
          expect(errorArg).toContain('Unsupported Python file format')
          expect(errorArg).toContain('# %%')
          expect(errorArg).toContain('@app.cell')
        } finally {
          // Clean up temp files
          fs.rmSync(tempDir, { recursive: true })
        }
      })

      it('returns JSON error for unsupported format', async () => {
        await action('package.json', { dryRun: true, output: 'json' })

        expect(process.exitCode).toBe(2)
        const jsonOutput = getJsonOutput(consoleLogSpy) as { success: boolean; error: string }
        expect(jsonOutput.success).toBe(false)
        expect(jsonOutput.error).toContain('Unsupported file type')
      })
    })

    describe('actual execution (non dry-run)', () => {
      it('executes converted .ipynb file with runProject', async () => {
        setupSuccessfulRun()

        await action(JUPYTER_FILE, {})

        expect(mockRunProject).toHaveBeenCalled()
        // First argument should be a DeepnoteFile object (not a path string)
        const firstArg = mockRunProject.mock.calls[0][0]
        expect(firstArg).toHaveProperty('project')
        expect(firstArg.project).toHaveProperty('notebooks')
      })

      it('executes converted percent format file', async () => {
        setupSuccessfulRun()

        await action(PERCENT_FILE, {})

        expect(mockRunProject).toHaveBeenCalled()
        const firstArg = mockRunProject.mock.calls[0][0]
        expect(firstArg).toHaveProperty('project')
      })

      it('executes converted .qmd file', async () => {
        setupSuccessfulRun()

        await action(QUARTO_FILE, {})

        expect(mockRunProject).toHaveBeenCalled()
        const firstArg = mockRunProject.mock.calls[0][0]
        expect(firstArg).toHaveProperty('project')
      })
    })

    describe('--open flag', () => {
      beforeEach(() => {
        mockOpenDeepnoteFileInCloud.mockReset()
        mockOpenDeepnoteFileInCloud.mockResolvedValue({
          url: 'https://deepnote.com/launch?importId=test-id',
          importId: 'test-id',
        })
      })

      it('opens in Deepnote Cloud after successful execution with native .deepnote file', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, { open: true })

        expect(mockOpenDeepnoteFileInCloud).toHaveBeenCalledTimes(1)
        // Should be called with the original file path (or a path ending in .deepnote)
        const calledPath = mockOpenDeepnoteFileInCloud.mock.calls[0][0]
        expect(calledPath).toContain('.deepnote')
      })

      it('opens in Deepnote Cloud after successful execution with converted .ipynb file', async () => {
        setupSuccessfulRun()

        await action(JUPYTER_FILE, { open: true })

        expect(mockOpenDeepnoteFileInCloud).toHaveBeenCalledTimes(1)
        // For converted files, a temp .deepnote file is created
        const calledPath = mockOpenDeepnoteFileInCloud.mock.calls[0][0]
        expect(calledPath).toContain('.deepnote')
      })

      it('does not open in Deepnote Cloud when execution fails', async () => {
        setupSuccessfulRun({ failedBlocks: 1 })

        await action(HELLO_WORLD_FILE, { open: true })

        expect(mockOpenDeepnoteFileInCloud).not.toHaveBeenCalled()
      })

      it('does not open when --open flag is not set', async () => {
        setupSuccessfulRun()

        await action(HELLO_WORLD_FILE, {})

        expect(mockOpenDeepnoteFileInCloud).not.toHaveBeenCalled()
      })

      it('cleans up temp file after uploading converted file', async () => {
        setupSuccessfulRun()

        await action(JUPYTER_FILE, { open: true })

        expect(mockOpenDeepnoteFileInCloud).toHaveBeenCalled()
        // The temp file should be cleaned up (verify by checking the path no longer exists)
        const calledPath = mockOpenDeepnoteFileInCloud.mock.calls[0][0]
        // If it was a temp file, it should have been in os.tmpdir()
        if (calledPath.includes(os.tmpdir())) {
          expect(fs.existsSync(calledPath)).toBe(false)
        }
      })
    })
  })

  describe('--prompt flag', () => {
    let program: Command
    let action: (path: string | undefined, options: RunOptions) => Promise<void>
    let programErrorSpy: Mock

    beforeEach(() => {
      vi.clearAllMocks()
      vi.restoreAllMocks()
      vi.unstubAllEnvs()

      delete process.env[DEEPNOTE_TOKEN_ENV]
      mockGetBlockDependencies.mockResolvedValue([])
      mockGetUpstreamBlocks.mockResolvedValue({
        status: 'success',
        blocksToExecuteWithDeps: [],
        newlyComputedBlocksContentDeps: [],
      })
      mockParseIntegrationsFile.mockResolvedValue({ integrations: [], issues: [] })
      mockInjectIntegrationEnvVarsAndCheckCredentials.mockResolvedValue([])
      mockSaveExecutionSnapshot.mockResolvedValue({
        snapshotPath: '/mock/snapshot.snapshot.deepnote',
        timestampedSnapshotPath: '/mock/snapshot-timestamped.snapshot.deepnote',
      })

      program = new Command()
      program.exitOverride()
      action = createRunAction(program)

      vi.spyOn(console, 'log').mockImplementation(() => {})
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
      programErrorSpy = vi.spyOn(program, 'error').mockImplementation(() => {
        throw new Error('program.error called')
      })
    })

    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it('errors when neither path nor --prompt is provided', async () => {
      await expect(action(undefined, {})).rejects.toThrow('program.error called')
      expect(programErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Missing required argument'),
        expect.objectContaining({ exitCode: 2 })
      )
    })

    it('creates in-memory file and runs with --prompt and no path', async () => {
      setupSuccessfulRun()

      await action(undefined, { prompt: 'Say hello' })

      expect(mockRunProject).toHaveBeenCalledTimes(1)
      const [file] = mockRunProject.mock.calls[0]
      expect(file.project.notebooks).toHaveLength(1)
      expect(file.project.notebooks[0].blocks).toHaveLength(1)
      expect(file.project.notebooks[0].blocks[0].type).toBe('agent')
      expect(file.project.notebooks[0].blocks[0].content).toBe('Say hello')
    })

    it('appends agent block to existing file with --prompt and path', async () => {
      setupSuccessfulRun()

      await action(HELLO_WORLD_FILE, { prompt: 'Analyze data' })

      expect(mockRunProject).toHaveBeenCalledTimes(1)
      const [file] = mockRunProject.mock.calls[0]
      const blocks = file.project.notebooks[file.project.notebooks.length - 1].blocks
      const lastBlock = blocks[blocks.length - 1]
      expect(lastBlock.type).toBe('agent')
      expect(lastBlock.content).toBe('Analyze data')
    })

    it('passes integrations to engine when --prompt is used', async () => {
      const mockIntegrations = [
        {
          id: 'pg-1',
          name: 'Postgres',
          type: 'pgsql',
          metadata: { host: 'localhost', port: '5432', database: 'db', user: 'u' },
        },
      ] as DatabaseIntegrationConfig[]
      mockParseIntegrationsFile.mockResolvedValue({ integrations: mockIntegrations, issues: [] })
      setupSuccessfulRun()

      await action(undefined, { prompt: 'Query the DB' })

      expect(mockRunProject).toHaveBeenCalledTimes(1)
      const [, options] = mockRunProject.mock.calls[0]
      expect(options.integrations).toEqual([{ id: 'pg-1', name: 'Postgres', type: 'pgsql' }])
    })

    it('--list-inputs errors without a path', async () => {
      await expect(action(undefined, { prompt: 'test', listInputs: true })).rejects.toThrow('program.error called')
      expect(programErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('--list-inputs requires a file path'),
        expect.objectContaining({ exitCode: 2 })
      )
    })

    it('--dry-run errors without a path', async () => {
      await expect(action(undefined, { prompt: 'test', dryRun: true })).rejects.toThrow('program.error called')
      expect(programErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('--dry-run requires a file path'),
        expect.objectContaining({ exitCode: 2 })
      )
    })
  })
})

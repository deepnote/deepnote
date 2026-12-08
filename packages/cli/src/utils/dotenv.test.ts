import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockWarn = vi.hoisted(() => vi.fn())
vi.mock('../output', () => ({ warn: mockWarn }))

import { readDotEnv, updateDotEnv } from './dotenv'

describe('dotenv utilities', () => {
  let tempDir: string
  let envFilePath: string

  beforeEach(async () => {
    vi.clearAllMocks()
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dotenv-test-'))
    envFilePath = path.join(tempDir, '.env')
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true })
  })

  describe('readDotEnv', () => {
    it('parses standard KEY=value pairs', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=hello\nANOTHER=world\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello', ANOTHER: 'world' })
    })

    it('handles double-quoted values', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR="hello world"\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello world' })
    })

    it('handles single-quoted values', async () => {
      await fs.writeFile(envFilePath, "MY_VAR='hello world'\n")
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello world' })
    })

    it('handles values with equals signs', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=pass=word=123\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'pass=word=123' })
    })

    it('handles empty values', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: '' })
    })

    it('ignores comments', async () => {
      await fs.writeFile(envFilePath, '# This is a comment\nMY_VAR=hello\n# Another comment\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello' })
    })

    it('ignores empty lines', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=hello\n\nANOTHER=world\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello', ANOTHER: 'world' })
    })

    it('returns empty object for missing file', async () => {
      const result = await readDotEnv(path.join(tempDir, 'nonexistent.env'))
      expect(result).toEqual({})
    })

    it('skips malformed lines without equals sign', async () => {
      await fs.writeFile(envFilePath, 'VALID=value\nINVALID LINE\nANOTHER=test\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ VALID: 'value', ANOTHER: 'test' })
    })

    it('handles escape sequences in double-quoted values', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR="line1\\nline2"\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'line1\nline2' })
    })

    it('handles escaped quotes in double-quoted values', async () => {
      // Note: dotenv package preserves backslash-escaped quotes as-is
      await fs.writeFile(envFilePath, 'MY_VAR="hello \\"world\\""\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello \\"world\\"' })
    })
  })

  describe('updateDotEnv', () => {
    it('creates new file with variables', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'hello', ANOTHER: 'world' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello', ANOTHER: 'world' })
    })

    it('updates existing variable value', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=old_value\n')
      await updateDotEnv(envFilePath, { MY_VAR: 'new_value' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'new_value' })
    })

    it('appends new variables at end', async () => {
      await fs.writeFile(envFilePath, 'EXISTING=value\n')
      await updateDotEnv(envFilePath, { NEW_VAR: 'new_value' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ EXISTING: 'value', NEW_VAR: 'new_value' })
    })

    it('preserves existing variables not in updates', async () => {
      await fs.writeFile(envFilePath, 'KEEP_ME=original\nUPDATE_ME=old\n')
      await updateDotEnv(envFilePath, { UPDATE_ME: 'new' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ KEEP_ME: 'original', UPDATE_ME: 'new' })
    })

    it('preserves comments', async () => {
      await fs.writeFile(envFilePath, '# Database credentials\nDB_PASS=secret\n')
      await updateDotEnv(envFilePath, { DB_PASS: 'new_secret' })
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toContain('# Database credentials')
    })

    it('preserves empty lines', async () => {
      await fs.writeFile(envFilePath, 'VAR1=value1\n\nVAR2=value2\n')
      await updateDotEnv(envFilePath, { VAR1: 'updated' })
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toContain('\n\n')
    })

    it('handles values with special characters', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'pass$word#test' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'pass$word#test' })
    })

    it('handles values with spaces', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'hello world' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'hello world' })
    })

    it('handles values with newlines', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'line1\nline2' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'line1\nline2' })
    })

    it('handles values with quotes', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'say "hello"' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'say "hello"' })
    })

    it('handles values with single quotes and dollar signs', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: "it's $HOME" })
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe(`MY_VAR="it's $HOME"\n`)
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: "it's $HOME" })
    })

    it('handles values with both single and double quotes', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: `it's called "test"` })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: `it's called "test"` })
    })

    it('handles env: prefix values without resolving them', async () => {
      await updateDotEnv(envFilePath, { MY_VAR: 'env:SOME_OTHER_VAR' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'env:SOME_OTHER_VAR' })
    })

    it('handles very long values', async () => {
      const longValue = 'a'.repeat(5000)
      await updateDotEnv(envFilePath, { MY_VAR: longValue })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: longValue })
    })

    it('creates parent directories if needed', async () => {
      const nestedPath = path.join(tempDir, 'nested', 'dir', '.env')
      await updateDotEnv(nestedPath, { MY_VAR: 'value' })
      const result = await readDotEnv(nestedPath)
      expect(result).toEqual({ MY_VAR: 'value' })
    })

    it('handles empty existing file', async () => {
      await fs.writeFile(envFilePath, '')
      await updateDotEnv(envFilePath, { MY_VAR: 'value' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'value' })
    })

    it.each([
      ['abc\rINJECTED=1', 'MY_VAR="abc\\rINJECTED=1"\n'],
      ['abc\r\nINJECTED=1', 'MY_VAR="abc\\r\\nINJECTED=1"\n'],
    ])('writes %j without injecting a variable', async (value, content) => {
      await updateDotEnv(envFilePath, { MY_VAR: value })
      expect(await fs.readFile(envFilePath, 'utf-8')).toBe(content)
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: value })
    })

    it.each([
      { prefix: 'no prefix', existing: 'MY_VAR=abc\rINJECTED=1\nOTHER=keep\n' },
      { prefix: 'a byte order mark', existing: '\uFEFFMY_VAR=abc\rINJECTED=1\nOTHER=keep\n' },
      { prefix: 'export', existing: 'export MY_VAR=abc\rINJECTED=1\nOTHER=keep\n' },
    ])('replaces the whole poisoned line with $prefix', async ({ existing }) => {
      await fs.writeFile(envFilePath, existing)
      await updateDotEnv(envFilePath, { MY_VAR: 'new' })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: 'new', OTHER: 'keep' })
    })

    it('keeps the carriage return of a replaced CRLF line', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=old\r\nOTHER=keep\r\n')
      await updateDotEnv(envFilePath, { MY_VAR: 'new' })
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe('MY_VAR=new\r\nOTHER=keep\r\n')
    })

    it('writes string replacement patterns literally', async () => {
      await fs.writeFile(envFilePath, 'MY_VAR=old\nOTHER=keep\n')
      await updateDotEnv(envFilePath, { MY_VAR: "x$'y$`z$&" })
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: "x$'y$`z$&", OTHER: 'keep' })
    })

    it.each(['C:\\new\\path', '\tsecret\t', 'a\'b"c`', 'abc\r"INJECTED=1', 'C:\\new\\'])(
      'reads back %j exactly',
      async value => {
        await updateDotEnv(envFilePath, { MY_VAR: value })
        const result = await readDotEnv(envFilePath)
        expect(result).toEqual({ MY_VAR: value })
      }
    )

    it.each([
      { name: 'U+2028', separator: '\u2028' },
      { name: 'U+2029', separator: '\u2029' },
    ])('skips a value containing $name', async ({ separator }) => {
      const skipped = await updateDotEnv(envFilePath, { FIRST: '\\', SECOND: `${separator}INJECTED=1#${separator}` })
      expect(skipped).toEqual(['SECOND'])
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ FIRST: '\\' })
      expect(mockWarn).toHaveBeenCalledTimes(1)
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('SECOND'))
      expect(mockWarn).not.toHaveBeenCalledWith(expect.stringContaining('INJECTED'))
    })

    it('skips a value that an entry written by CLI 0.14.0 would swallow', async () => {
      await fs.writeFile(envFilePath, 'X="C:\\\\"\n')
      const skipped = await updateDotEnv(envFilePath, { B: 'q" #' })
      expect(skipped).toEqual(['B'])
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe('X="C:\\\\"\n')
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ X: 'C:\\\\' })
    })

    it('skips a quoted value whose only closing quote follows a backslash', async () => {
      const skipped = await updateDotEnv(envFilePath, { A: ' \\', B: "it' #x" })
      expect(skipped).toEqual(['A'])
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ B: "it' #x" })
    })

    it('skips a value that cannot be read back, keeps its old entry, and writes the rest', async () => {
      await fs.writeFile(envFilePath, 'BAD=old\n')
      const skipped = await updateDotEnv(envFilePath, { BAD: 'a\nb\\nc', GOOD: 'ok' })
      expect(skipped).toEqual(['BAD'])
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ BAD: 'old', GOOD: 'ok' })
      expect(mockWarn).toHaveBeenCalledTimes(1)
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('BAD'))
      expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining(envFilePath))
      expect(mockWarn).not.toHaveBeenCalledWith(expect.stringContaining('a\nb\\nc'))
    })

    it('skips a value whose replacement would expose the inner lines of a multi-line entry', async () => {
      const existing = 'MY_VAR="-----BEGIN KEY-----\nINJECTED=1\n-----END KEY-----"\nOTHER=keep\n'
      await fs.writeFile(envFilePath, existing)
      const skipped = await updateDotEnv(envFilePath, { MY_VAR: 'new' })
      expect(skipped).toEqual(['MY_VAR'])
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe(existing)
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ MY_VAR: '-----BEGIN KEY-----\nINJECTED=1\n-----END KEY-----', OTHER: 'keep' })
    })

    it('restores a variable that a poisoned line overrode', async () => {
      await fs.writeFile(envFilePath, 'X=good\nMY_VAR=abc\rX=evil\n')
      const skipped = await updateDotEnv(envFilePath, { MY_VAR: 'new' })
      expect(skipped).toEqual([])
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ X: 'good', MY_VAR: 'new' })
    })

    it('skips a value whose replacement would expose a new value for a key of the replaced line', async () => {
      const existing = 'TOKEN=legit\nMY_VAR="\rTOKEN=x\nTOKEN=evil\n"\n'
      await fs.writeFile(envFilePath, existing)
      const skipped = await updateDotEnv(envFilePath, { MY_VAR: 'new' })
      expect(skipped).toEqual(['MY_VAR'])
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe(existing)
      const result = await readDotEnv(envFilePath)
      expect(result).toEqual({ TOKEN: 'legit', MY_VAR: '\nTOKEN=x\nTOKEN=evil\n' })
    })

    it('skips a value whose replacement would change another entry', async () => {
      const existing = 'B="line1\nA=stale\n"\n'
      await fs.writeFile(envFilePath, existing)
      const skipped = await updateDotEnv(envFilePath, { A: 'fresh' })
      expect(skipped).toEqual(['A'])
      const content = await fs.readFile(envFilePath, 'utf-8')
      expect(content).toBe(existing)
    })
  })
})

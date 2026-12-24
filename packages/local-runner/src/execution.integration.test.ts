import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  createToolkitLeakGuard,
  integrationPython,
  requireToolkit,
  type ToolkitLeakGuard,
} from '../../../test-helpers/integration-python'
import { runWithInputs } from './run-with-inputs'

// Runs against a real deepnote-toolkit server; part of `pnpm test:integration`, see
// vitest.integration.config.ts for how the interpreter is chosen.
const python = integrationPython()

const NOTEBOOK = `metadata:
  createdAt: '2026-01-01T00:00:00.000Z'
project:
  id: p1
  name: Integration
  notebooks:
    - id: nb1
      name: NB
      blocks:
        - blockGroup: g1
          content: ''
          id: i-count
          metadata:
            deepnote_variable_name: count
            deepnote_variable_value: '3'
            deepnote_slider_min_value: 1
            deepnote_slider_max_value: 100
            deepnote_slider_step: 1
          sortingKey: a0
          type: input-slider
        - blockGroup: g2
          content: print(f"count = {count}")
          id: c1
          metadata: {}
          sortingKey: a1
          type: code
version: '1.0.0'
`

const SQL_NOTEBOOK = `metadata:
  createdAt: '2026-01-01T00:00:00.000Z'
project:
  id: p1
  name: Integration
  notebooks:
    - id: nb1
      name: NB
      blocks:
        - blockGroup: g1
          content: |-
            import pandas as pd
            orders = pd.DataFrame({'amount': [10, 20, 12]})
          id: c1
          metadata: {}
          sortingKey: a0
          type: code
        - blockGroup: g2
          content: SELECT SUM(amount) AS total FROM orders
          id: s1
          metadata:
            sql_integration_id: deepnote-dataframe-sql
            deepnote_variable_name: totals
          sortingKey: a1
          type: sql
        - blockGroup: g3
          content: print(f"total = {int(totals['total'].sum())}")
          id: c2
          metadata: {}
          sortingKey: a2
          type: code
version: '1.0.0'
`

describe('runWithInputs against a real deepnote-toolkit server', () => {
  let leakGuard: ToolkitLeakGuard

  beforeAll(() => {
    requireToolkit(python)
    leakGuard = createToolkitLeakGuard(python)
  })

  afterEach(async () => {
    await leakGuard.assertNone()
  })

  it('executes with an overridden input and echoes it in stdout', async () => {
    const result = await runWithInputs(NOTEBOOK, { count: 7 }, { pythonEnv: python })

    const stdout = result.outputs
      .flatMap(o => o.outputs)
      .map(output => (output as { text?: string }).text ?? '')
      .join('')

    expect(stdout).toContain('count = 7')
    expect(result.summary.failedBlocks).toBe(0)
  })
  it('runs a SQL block against an integration declared in .deepnote.env.yaml', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lr-integration-'))
    try {
      writeFileSync(join(dir, 'nb.deepnote'), SQL_NOTEBOOK)
      writeFileSync(
        join(dir, '.deepnote.env.yaml'),
        `integrations:
  - id: deepnote-dataframe-sql
    name: DataFrame SQL
    type: pandas-dataframe
    metadata: {}
`
      )

      const result = await runWithInputs(join(dir, 'nb.deepnote'), {}, { pythonEnv: python, persistSnapshot: false })

      expect(result.summary.failedBlocks).toBe(0)
      expect(result.outputs.find(o => o.blockId === 'c2')?.outputs).toEqual([
        expect.objectContaining({ text: 'total = 42\n' }),
      ])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSqlEnvVarName } from '@deepnote/database-integrations'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadIntegrationEnv } from './load-integration-env'

const DATAFRAME_SQL = `integrations:
  - id: deepnote-dataframe-sql
    name: DataFrame SQL
    type: pandas-dataframe
    metadata: {}
`

function postgres(id: string, password: string): string {
  return `  - id: ${id}
    name: ${id}
    type: pgsql
    metadata:
      host: localhost
      port: '5432'
      database: db
      user: analyst
      password: ${password}
`
}

let dir: string
const onWarning = vi.fn<(message: string) => void>()

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deepnote-integration-env-'))
  onWarning.mockClear()
})

afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(dir, { recursive: true, force: true })
})

function writeIntegrations(yaml: string): void {
  writeFileSync(join(dir, '.deepnote.env.yaml'), yaml)
}

describe('loadIntegrationEnv', () => {
  it('returns no variables and no warning when there is no integrations file', async () => {
    writeFileSync(join(dir, '.env'), 'WAREHOUSE_PASSWORD=secret\n')

    expect(await loadIntegrationEnv(dir, onWarning)).toEqual({})
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('treats an empty integrations file as no integrations', async () => {
    writeIntegrations('')

    expect(await loadIntegrationEnv(dir, onWarning)).toEqual({})
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('returns the connection of the built-in dataframe SQL integration', async () => {
    writeIntegrations(DATAFRAME_SQL)

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(JSON.parse(env.SQL_DEEPNOTE_DATAFRAME_SQL)).toMatchObject({ url: 'deepnote+duckdb:///:memory:' })
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('leaves process.env untouched', async () => {
    writeIntegrations(`integrations:\n${postgres('warehouse', 'secret')}`)
    const before = { ...process.env }

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(env).toHaveProperty(getSqlEnvVarName('warehouse'))
    expect(process.env).toEqual(before)
  })

  it('resolves env: references from .env, with real environment variables taking precedence', async () => {
    writeIntegrations(
      `integrations:\n${postgres('from-file', 'env:LOCAL_RUNNER_TEST_FILE_PW')}${postgres('from-process', 'env:LOCAL_RUNNER_TEST_BOTH_PW')}`
    )
    writeFileSync(join(dir, '.env'), "LOCAL_RUNNER_TEST_FILE_PW='file # pw'\nLOCAL_RUNNER_TEST_BOTH_PW=overridden\n")
    vi.stubEnv('LOCAL_RUNNER_TEST_BOTH_PW', 'real')

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(env.FROM_FILE_PASSWORD).toBe('file # pw')
    expect(env.FROM_PROCESS_PASSWORD).toBe('real')
    expect(onWarning).not.toHaveBeenCalled()
  })

  it('warns about an integration it cannot load and still loads the others', async () => {
    writeIntegrations(
      `integrations:\n${postgres('broken', 'env:LOCAL_RUNNER_TEST_UNDEFINED')}${postgres('working', 'secret')}`
    )

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(env).toHaveProperty(getSqlEnvVarName('working'))
    expect(env).not.toHaveProperty(getSqlEnvVarName('broken'))
    expect(onWarning).toHaveBeenCalledOnce()
    expect(onWarning.mock.calls[0][0]).toContain('LOCAL_RUNNER_TEST_UNDEFINED')
  })

  it('warns about a connection that cannot be built', async () => {
    writeIntegrations(`integrations:
  - id: bad-sa
    name: Bad service account
    type: big-query
    metadata:
      service_account: not valid json
`)

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(env).not.toHaveProperty(getSqlEnvVarName('bad-sa'))
    expect(onWarning).toHaveBeenCalledOnce()
  })

  it('names an integration whose per-user authentication it does not support', async () => {
    writeIntegrations(`integrations:
  - id: federated-bq
    name: Federated BigQuery
    type: big-query
    metadata:
      authMethod: google-oauth
      project: my-project
      clientId: client-id
      clientSecret: client-secret
`)

    const env = await loadIntegrationEnv(dir, onWarning)

    expect(env).not.toHaveProperty(getSqlEnvVarName('federated-bq'))
    expect(Object.values(env)).not.toContain('client-secret')
    expect(onWarning).toHaveBeenCalledOnce()
    expect(onWarning.mock.calls[0][0]).toContain('"federated-bq" uses "google-oauth" authentication')
  })

  it.each([
    ['invalid YAML', () => writeIntegrations('integrations: [')],
    ['an unreadable file', () => mkdirSync(join(dir, '.deepnote.env.yaml'))],
  ])('warns instead of throwing for %s', async (_name, setUp) => {
    setUp()

    expect(await loadIntegrationEnv(dir, onWarning)).toEqual({})
    expect(onWarning).toHaveBeenCalledOnce()
    expect(onWarning.mock.calls[0][0]).toContain('.deepnote.env.yaml')
  })

  it('does not need a warning callback', async () => {
    writeIntegrations('integrations: [')

    expect(await loadIntegrationEnv(dir)).toEqual({})
  })
})

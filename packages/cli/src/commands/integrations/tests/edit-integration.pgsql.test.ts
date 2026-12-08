import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { screen } from '@inquirer/testing/vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockLog = vi.hoisted(() => vi.fn())
const mockWarn = vi.hoisted(() => vi.fn())
vi.mock('../../../output', () => ({
  debug: vi.fn(),
  log: mockLog,
  output: vi.fn(),
  error: vi.fn(),
  warn: mockWarn,
}))

vi.mock('../../../utils/process-env', () => ({
  getProcessEnv: () => ({}),
}))

import { editIntegration } from '../edit-integration'

describe('edit-integration pgsql', () => {
  let tempDir: string

  const EXISTING_ENV = 'PG_ID_001__PASSWORD=old-pass\nPG_ID_002__PASSWORD=old-pass-2\n'
  const SINGLE_INTEGRATION_ENV = 'PG_ID_001__PASSWORD=secret-pass\n'

  const EXISTING_YAML = `#yaml-language-server: $schema=https://example.com/schema.json

integrations:
  - id: pg-id-001
    name: Production DB
    type: pgsql
    federated_auth_method: null
    metadata:
      host: prod.example.com
      port: "5432"
      database: production
      user: admin
      password: env:PG_ID_001__PASSWORD
  - id: pg-id-002
    name: Staging DB
    type: pgsql
    federated_auth_method: null
    metadata:
      host: staging.example.com
      port: "5432"
      database: staging
      user: stg_user
      password: env:PG_ID_002__PASSWORD
`

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    tempDir = await mkdtemp(join(tmpdir(), 'edit-integration-pgsql-test-'))
  })

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true })
  })

  it('edits pgsql integration keeping all defaults', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    await writeFile(filePath, EXISTING_YAML)
    await writeFile(envFilePath, EXISTING_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-001' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Production DB)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (prod.example.com)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (production)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (admin)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (y/N)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.keypress('enter')

    await promise

    const yamlContent = await readFile(filePath, 'utf-8')
    expect(yamlContent).toMatchInlineSnapshot(`
      "#yaml-language-server: $schema=https://example.com/schema.json

      integrations:
        - id: pg-id-001
          name: Production DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: prod.example.com
            port: "5432"
            database: production
            user: admin
            password: env:PG_ID_001__PASSWORD
        - id: pg-id-002
          name: Staging DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: staging.example.com
            port: "5432"
            database: staging
            user: stg_user
            password: env:PG_ID_002__PASSWORD
      "
    `)

    const envContent = await readFile(envFilePath, 'utf-8')
    expect(envContent).toEqual(EXISTING_ENV)
  })

  it('updates field values when user types new values', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    await writeFile(filePath, EXISTING_YAML)
    await writeFile(envFilePath, EXISTING_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-002' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Staging DB)')
    screen.type('Dev DB')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (staging.example.com)')
    screen.type('dev.example.com')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (staging)')
    screen.type('dev_db')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (stg_user)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    screen.type('old-pass-2')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (y/N)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.keypress('enter')

    await promise

    const yamlContent = await readFile(filePath, 'utf-8')
    expect(yamlContent).toMatchInlineSnapshot(`
      "#yaml-language-server: $schema=https://example.com/schema.json

      integrations:
        - id: pg-id-001
          name: Production DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: prod.example.com
            port: "5432"
            database: production
            user: admin
            password: env:PG_ID_001__PASSWORD
        - id: pg-id-002
          name: Dev DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: dev.example.com
            port: "5432"
            database: dev_db
            user: stg_user
            password: env:PG_ID_002__PASSWORD
      "
    `)

    const envContent = await readFile(envFilePath, 'utf-8')
    expect(envContent).toEqual(EXISTING_ENV)
  })

  it('removes SSH fields when SSH tunnel is disabled during edit', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    const yamlWithSsh = `#yaml-language-server: $schema=https://example.com/schema.json

integrations:
  - id: pg-id-001
    name: Production DB
    type: pgsql
    federated_auth_method: null
    metadata:
      host: prod.example.com
      port: "5432"
      database: production
      user: admin
      password: env:PG_ID_001__PASSWORD
      sshEnabled: true
      sshHost: ssh.example.com
      sshPort: "22"
      sshUser: tunnel_user
`

    await writeFile(filePath, yamlWithSsh)
    await writeFile(envFilePath, SINGLE_INTEGRATION_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-001' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Production DB)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (prod.example.com)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (production)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (admin)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (Y/n)')
    screen.type('n')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.keypress('enter')

    await promise

    const yamlContent = await readFile(filePath, 'utf-8')

    expect(yamlContent).toMatchInlineSnapshot(`
      "#yaml-language-server: $schema=https://example.com/schema.json

      integrations:
        - id: pg-id-001
          name: Production DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: prod.example.com
            port: "5432"
            database: production
            user: admin
            password: env:PG_ID_001__PASSWORD
      "
    `)

    const envContent = await readFile(envFilePath, 'utf-8')
    expect(envContent).toEqual(SINGLE_INTEGRATION_ENV)
  })

  it('preserves existing password when user presses Enter on secret field', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    await writeFile(filePath, EXISTING_YAML)
    await writeFile(envFilePath, EXISTING_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-001' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Production DB)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (prod.example.com)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (production)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (admin)')
    screen.keypress('enter')

    // Press Enter without typing — should keep the existing secret
    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (y/N)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.keypress('enter')

    await promise

    const yamlContent = await readFile(filePath, 'utf-8')
    expect(yamlContent).toEqual(EXISTING_YAML)

    const envContent = await readFile(envFilePath, 'utf-8')
    // The password env var must still hold the original secret value,
    // proving the defaultValue was returned by the prompt (hasDefault && !result.trim() branch).
    expect(envContent).toEqual(EXISTING_ENV)
  })

  it('keeps the existing .env entry when the new password would not read back unchanged', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    await writeFile(filePath, EXISTING_YAML)
    await writeFile(envFilePath, EXISTING_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-001' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Production DB)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (prod.example.com)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (production)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (admin)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    // With every quote character, a #, and no backslash, no single-line .env encoding reads this value back.
    screen.type('a\'b"c`d#e')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (y/N)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.keypress('enter')

    await promise

    expect(mockWarn).toHaveBeenCalledWith(expect.stringContaining('PG_ID_001__PASSWORD'))
    expect(mockWarn).toHaveBeenLastCalledWith(expect.stringContaining('Skipped 1 of 1 secret(s)'))
    expect(mockLog).not.toHaveBeenCalledWith(expect.stringContaining('Updated'))
    expect(await readFile(envFilePath, 'utf-8')).toBe(EXISTING_ENV)
  })

  it('adds SSL fields when SSL is enabled on a plain integration', async () => {
    const filePath = join(tempDir, 'integrations.yaml')
    const envFilePath = join(tempDir, '.env')

    await writeFile(filePath, EXISTING_YAML)
    await writeFile(envFilePath, SINGLE_INTEGRATION_ENV)

    const promise = editIntegration({ file: filePath, envFile: envFilePath, id: 'pg-id-001' })

    await screen.next()
    expect(screen.getScreen()).toContain('Integration name: (Production DB)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Host: (prod.example.com)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Port: (5432)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Database: (production)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('User: (admin)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Password:')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSH tunnel: (y/N)')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('Enable SSL: (y/N)')
    screen.type('y')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('CA Certificate Name:')
    screen.type('my-ca-cert')
    screen.keypress('enter')

    await screen.next()
    expect(screen.getScreen()).toContain('CA Certificate:')
    screen.type('cert-content-here')
    screen.keypress('enter')

    await promise

    const yamlContent = await readFile(filePath, 'utf-8')
    const envContent = await readFile(envFilePath, 'utf-8')
    expect(yamlContent).toMatchInlineSnapshot(`
      "#yaml-language-server: $schema=https://example.com/schema.json

      integrations:
        - id: pg-id-001
          name: Production DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: prod.example.com
            port: "5432"
            database: production
            user: admin
            password: env:PG_ID_001__PASSWORD
            sslEnabled: true
            caCertificateName: my-ca-cert
            caCertificateText: env:PG_ID_001__CACERTIFICATETEXT
        - id: pg-id-002
          name: Staging DB
          type: pgsql
          federated_auth_method: null
          metadata:
            host: staging.example.com
            port: "5432"
            database: staging
            user: stg_user
            password: env:PG_ID_002__PASSWORD
      "
    `)
    expect(envContent).toMatchInlineSnapshot(`
      "PG_ID_001__PASSWORD=secret-pass
      PG_ID_001__CACERTIFICATETEXT=cert-content-here
      "
    `)
  })
})

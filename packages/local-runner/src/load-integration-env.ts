import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decodeUtf8NoBom } from '@deepnote/blocks'
import {
  DEFAULT_ENV_FILE,
  DEFAULT_INTEGRATIONS_FILE,
  getEnvironmentVariablesForIntegrations,
  getSqlEnvVarName,
  isFederatedAuthMethod,
  parseIntegrations,
} from '@deepnote/database-integrations'
import dotenv from 'dotenv'

/**
 * Environment variables that connect a local kernel to the integrations declared in
 * `.deepnote.env.yaml` in `workingDirectory`, the file `deepnote run` reads. `env:` references resolve
 * against `process.env`, then a `.env` file in the same directory.
 *
 * The variables are returned rather than set on `process.env`, so runs in one process can't see each
 * other's credentials.
 *
 * A missing file means no integrations. Anything else that keeps an integration from connecting is
 * passed to `onWarning` and the rest still load; a SQL block that needs it then fails on its own.
 */
export async function loadIntegrationEnv(
  workingDirectory: string,
  onWarning?: (message: string) => void
): Promise<Record<string, string>> {
  const integrationsPath = join(workingDirectory, DEFAULT_INTEGRATIONS_FILE)
  const yaml = await readOptionalFile(integrationsPath, onWarning)
  if (yaml === undefined) return {}

  const dotEnv = await readOptionalFile(join(workingDirectory, DEFAULT_ENV_FILE), onWarning)
  const { integrations, issues } = parseIntegrations({
    yaml,
    env: { ...dotenv.parse(dotEnv ?? ''), ...process.env },
  })
  for (const issue of issues) {
    onWarning?.(`${integrationsPath}: ${issue.path ? `${issue.path}: ` : ''}${issue.message}`)
  }

  const { envVars, errors } = getEnvironmentVariablesForIntegrations(integrations, {
    projectRootDirectory: workingDirectory,
  })
  for (const error of errors) {
    onWarning?.(`${integrationsPath}: ${error.message}`)
  }
  const env = Object.fromEntries(envVars.map(({ name, value }) => [name, value]))

  // These need a token minted for the current user, so they get no connection variable.
  for (const { id, metadata } of integrations) {
    const authMethod = 'authMethod' in metadata ? metadata.authMethod : undefined
    if (authMethod && isFederatedAuthMethod(authMethod) && !(getSqlEnvVarName(id) in env)) {
      onWarning?.(
        `${integrationsPath}: Integration "${id}" uses "${authMethod}" authentication, which @deepnote/local-runner does not support.`
      )
    }
  }

  return env
}

/** The file's text, or `undefined` when it is missing or, after a warning, unreadable. */
async function readOptionalFile(path: string, onWarning?: (message: string) => void): Promise<string | undefined> {
  try {
    return decodeUtf8NoBom(await readFile(path))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      onWarning?.(`Could not read ${path}: ${error instanceof Error ? error.message : String(error)}`)
    }
    return undefined
  }
}

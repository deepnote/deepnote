#!/usr/bin/env node
import { startServer } from './server'

// Windows otherwise runs a `python` from the current folder before the one on `PATH`.
process.env.NoDefaultCurrentDirectoryInExePath ??= '1'

startServer().catch(() => {
  // Error already logged by server
  process.exit(1)
})

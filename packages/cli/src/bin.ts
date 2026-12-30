#!/usr/bin/env node
import { run } from './cli'

// Windows otherwise runs a `python` from the current folder before the one on `PATH`.
process.env.NoDefaultCurrentDirectoryInExePath ??= '1'

run()

import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProgram, run } from './cli'
import { resetOutputConfig } from './output'
import { version } from './version'

function runBashCompletion(script: string, words: string[]): string[] {
  const invocation = [
    script,
    'COMP_WORDS=("$@")',
    `COMP_CWORD=$((\${#COMP_WORDS[@]} - 1))`,
    '_deepnote_completions',
    `printf '%s\\n' "\${COMPREPLY[@]}"`,
  ].join('\n')
  const output = execFileSync('bash', ['-c', invocation, 'bash', ...words], { encoding: 'utf8' })

  return output.trim().split('\n').filter(Boolean)
}

describe('CLI', () => {
  beforeEach(() => {
    resetOutputConfig()
  })

  afterEach(() => {
    resetOutputConfig()
  })

  describe('createProgram', () => {
    it('creates a program with correct name', () => {
      const program = createProgram()
      expect(program.name()).toBe('deepnote')
    })

    it('has version set', () => {
      const program = createProgram()
      expect(program.version()).toBe(version)
    })

    it('has expected commands registered', () => {
      const program = createProgram()
      const commandNames = program.commands.map(cmd => cmd.name())

      expect(commandNames).toContain('inspect')
      expect(commandNames).toContain('run')
      expect(commandNames).toContain('publish')
      expect(commandNames).toContain('schedule')
      expect(commandNames).toContain('convert')
      expect(commandNames).toContain('validate')
      expect(commandNames).toContain('completion')
    })
  })

  describe('commands', () => {
    it('inspect command is properly configured', () => {
      const program = createProgram()
      const inspectCmd = program.commands.find(cmd => cmd.name() === 'inspect')

      expect(inspectCmd).toBeDefined()
      expect(inspectCmd?.description()).toBe('Inspect and display metadata from a .deepnote file')

      const optionFlags = inspectCmd?.options.map(o => o.flags)
      expect(optionFlags).toContain('-o, --output <format>')
    })

    it('run command is properly configured', () => {
      const program = createProgram()
      const runCmd = program.commands.find(cmd => cmd.name() === 'run')

      expect(runCmd).toBeDefined()
      expect(runCmd?.description()).toBe('Run a notebook file (.deepnote, .ipynb, .py, .qmd)')

      const optionFlags = runCmd?.options.map(o => o.flags)
      expect(optionFlags).toContain('--python <path>')
      expect(optionFlags).toContain('--cwd <path>')
      expect(optionFlags).toContain('--notebook <name>')
      expect(optionFlags).toContain('--block <id>')
      expect(optionFlags).toContain('-o, --output <format>')
      expect(optionFlags).toContain('--open')
      // Cloud execution flags
      expect(optionFlags).toContain('--cloud')
      expect(optionFlags).toContain('--notebook-id <uuid>')
      expect(optionFlags).toContain('--out <path>')
      expect(optionFlags).toContain('--storage-mode <mode>')
      expect(optionFlags).toContain('--timeout <seconds>')
      // --push is wired into the cloud run flow and visible, with --yes to confirm it in CI
      const pushOption = runCmd?.options.find(o => o.flags === '--push')
      expect(pushOption).toBeDefined()
      expect(pushOption?.hidden).toBe(false)
      expect(optionFlags).toContain('--yes')
    })

    it('completion command is properly configured', () => {
      const program = createProgram()
      const completionCmd = program.commands.find(cmd => cmd.name() === 'completion')

      expect(completionCmd).toBeDefined()
      expect(completionCmd?.description()).toBe('Generate shell completion scripts')
    })

    it('notebooks rename command is properly configured', () => {
      const program = createProgram()
      const notebooksCmd = program.commands.find(cmd => cmd.name() === 'notebooks')
      const renameCmd = notebooksCmd?.commands.find(cmd => cmd.name() === 'rename')

      expect(renameCmd).toBeDefined()
      expect(renameCmd?.description()).toBe('Rename a notebook in Deepnote Cloud')
      expect(renameCmd?.options.map(option => option.flags)).toContain('-o, --output <format>')
    })

    it('schedule command is properly configured', () => {
      const program = createProgram()
      const scheduleCmd = program.commands.find(cmd => cmd.name() === 'schedule')

      expect(scheduleCmd).toBeDefined()
      expect(scheduleCmd?.description()).toBe('Schedule recurring notebook runs in Deepnote Cloud')

      const optionFlags = scheduleCmd?.options.map(option => option.flags)
      expect(optionFlags).toEqual(
        expect.arrayContaining([
          '--hourly',
          '--daily',
          '--weekly <day>',
          '--monthly <day>',
          '--cron <expression>',
          '--at <time>',
          '--timezone <timezone>',
          '--notebook <name>',
          '--token <token>',
          '--url <url>',
          '--no-create',
          '--open',
          '--remove',
          '--list',
          '--schedule-id <id>',
          '--add',
          '--name <name>',
          '-i, --input <key=value>',
          '--clear-inputs',
          '-o, --output <format>',
        ])
      )
    })

    it('schedule collects repeated -i and --input values in order', async () => {
      const program = createProgram()
      const scheduleCmd = program.commands.find(cmd => cmd.name() === 'schedule')
      scheduleCmd?.action(() => {})

      await program.parseAsync(['schedule', 'report.deepnote', '--add', '-i', 'region=EU', '--input', 'dry_run=true'], {
        from: 'user',
      })

      expect(scheduleCmd?.opts()).toMatchObject({ add: true, input: ['region=EU', 'dry_run=true'] })
    })

    it('convert command is properly configured', () => {
      const program = createProgram()
      const convertCmd = program.commands.find(cmd => cmd.name() === 'convert')

      expect(convertCmd).toBeDefined()
      expect(convertCmd?.description()).toBe('Convert between notebook formats (.ipynb, .qmd, .py, .deepnote)')

      const optionFlags = convertCmd?.options.map(o => o.flags)
      expect(optionFlags).toContain('-o, --output <path>')
      expect(optionFlags).toContain('-n, --name <name>')
      expect(optionFlags).toContain('-f, --format <format>')
      expect(optionFlags).toContain('--open')
    })

    it('validate command is properly configured', () => {
      const program = createProgram()
      const validateCmd = program.commands.find(cmd => cmd.name() === 'validate')

      expect(validateCmd).toBeDefined()
      expect(validateCmd?.description()).toBe('Validate a .deepnote file against the schema')

      const optionFlags = validateCmd?.options.map(o => o.flags)
      expect(optionFlags).toContain('-o, --output <format>')
    })
  })

  describe('global options', () => {
    it('has --no-color option', () => {
      const program = createProgram()
      const options = program.options.map(o => o.flags)
      expect(options).toContain('--no-color')
    })

    it('has --debug option', () => {
      const program = createProgram()
      const options = program.options.map(o => o.flags)
      expect(options).toContain('--debug')
    })

    it('has --quiet option', () => {
      const program = createProgram()
      const options = program.options.map(o => o.flags)
      expect(options).toContain('-q, --quiet')
    })
  })

  describe('completion command', () => {
    it('generates bash completion script', async () => {
      const program = createProgram()
      program.exitOverride() // Prevent process.exit
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      await program.parseAsync(['completion', 'bash'], { from: 'user' })

      expect(consoleSpy).toHaveBeenCalled()
      const output = consoleSpy.mock.calls[0][0]
      expect(output).toContain('_deepnote_completions()')
      expect(output).toContain('COMPREPLY')
      expect(output).toContain('schedule')
      expect(output).toContain('--timezone')
      expect(output).toContain(`    # Handle --storage-mode option completion for detached cloud runs
    if [[ "\${prev}" == "--storage-mode" && "\${subcommand}" == "run" ]]; then
        COMPREPLY=( $(compgen -W "read-write readonly" -- "\${cur}") )
        return 0
    fi`)
      expect(output).toContain('--storage-mode --timeout --push --yes --url')
      expect(output).toContain(
        '--no-create --open --remove --list --schedule-id --add --name --input -i --clear-inputs -o --output'
      )
      expect(output).toContain(`integrations)
            COMPREPLY=( $(compgen -W "pull auth" -- "\${cur}") )`)
      expect(output).toContain(`auth)
            if [[ "\${subcommand}" == "integrations" || "\${subcommand}" == "auth" ]]; then
                if [[ "\${cur}" == -* ]]; then
                    COMPREPLY=( $(compgen -W "--file --env-file --domain --url --token" -- "\${cur}") )`)
      expect(runBashCompletion(output, ['deepnote', 'notebooks', 'rename', 'notebook-id', 'New name', '--'])).toEqual([
        '--url',
        '--token',
        '--output',
      ])
      expect(runBashCompletion(output, ['deepnote', 'notebooks', 'rename', 'notebook-id', 'New name', '-'])).toEqual([
        '-o',
        '--url',
        '--token',
        '--output',
      ])
      expect(
        runBashCompletion(output, ['deepnote', 'notebooks', 'rename', 'notebook-id', 'New name', '--output', ''])
      ).toEqual(['json'])
      expect(
        runBashCompletion(output, ['deepnote', 'notebooks', 'rename', 'notebook-id', 'New name', '-o', ''])
      ).toEqual(['json'])
      consoleSpy.mockRestore()
    })

    it('generates zsh completion script', async () => {
      const program = createProgram()
      program.exitOverride()
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      await program.parseAsync(['completion', 'zsh'], { from: 'user' })

      expect(consoleSpy).toHaveBeenCalled()
      const output = consoleSpy.mock.calls[0][0]
      expect(output).toContain('#compdef deepnote')
      expect(output).toContain('_deepnote()')
      expect(output).toContain('Schedule recurring notebook runs in Deepnote Cloud')
      expect(output).toContain(
        "'--storage-mode[Project-storage access for a detached cloud run]:mode:(read-write readonly)'"
      )
      expect(output).toContain("'--push[Push the local .deepnote blocks to the Deepnote notebook before running]'")
      expect(output).toContain("'--yes[Skip the --push confirmation prompt]'")
      expect(output).toContain("'--remove[Remove the notebook schedule]'")
      expect(output).toContain("'--list[List the notebook schedules and their ids]'")
      expect(output).toContain("'--schedule-id[Change or remove one schedule of the notebook]:schedule id:'")
      expect(output).toContain("'--add[Add another schedule to the notebook]'")
      expect(output).toContain("'--name[Name of the schedule]:name:'")
      expect(output).toContain("'*'{-i,--input}'[Input value for the schedule runs]:key=value:'")
      expect(output).toContain("'--clear-inputs[Remove the schedule input values]'")
      expect(output).toContain("'1: :->subcommand'")
      const integrationsBlock = output.slice(output.indexOf("'integrations subcommands'"))
      expect(integrationsBlock).toContain('case $words[1] in')
      const integrationsArgs = integrationsBlock.slice(integrationsBlock.indexOf('case $words[1] in'))
      const [authBranch, defaultBranch] = integrationsArgs.split('*)')
      expect(authBranch).toContain("'--domain[Deepnote domain]:domain:'")
      expect(defaultBranch.slice(0, defaultBranch.indexOf('esac'))).not.toContain('--domain')
      const notebooksBlock = output.slice(
        output.indexOf("'rename:Rename a notebook in Deepnote Cloud'"),
        output.indexOf("'notebooks subcommands'")
      )
      expect(notebooksBlock).toContain("'1: :->subcommand'")
      consoleSpy.mockRestore()
    })

    it('generates fish completion script', async () => {
      const program = createProgram()
      program.exitOverride()
      const consoleSpy = vi.spyOn(console, 'log').mockImplementation(() => {})

      await program.parseAsync(['completion', 'fish'], { from: 'user' })

      expect(consoleSpy).toHaveBeenCalled()
      const output = consoleSpy.mock.calls[0][0]
      expect(output).toContain('complete -c deepnote')
      expect(output).toContain('__fish_seen_subcommand_from schedule')
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from run' -l storage-mode -a 'read-write readonly' -d 'Project-storage access for a detached cloud run'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from run' -l push -d 'Push the local .deepnote blocks to the Deepnote notebook before running'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from run' -l yes -d 'Skip the --push confirmation prompt'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l remove -d 'Remove the notebook schedule'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l list -d 'List the notebook schedules and their ids'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l schedule-id -d 'Change or remove one schedule of the notebook'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l add -d 'Add another schedule to the notebook'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -s i -l input -d 'Input value for the schedule runs (can be repeated)'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l clear-inputs -d 'Remove the schedule input values'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from integrations' -a auth -d 'Authenticate a big-query integration using Google OAuth'"
      )
      expect(output).toContain(
        "complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l domain -d 'Deepnote domain'"
      )
      consoleSpy.mockRestore()
    })

    it('errors for unsupported shell', async () => {
      const program = createProgram()
      program.exitOverride()

      await expect(program.parseAsync(['completion', 'powershell'], { from: 'user' })).rejects.toThrow(
        'Unsupported shell'
      )
    })
  })

  describe('run', () => {
    it('is exported and callable', () => {
      expect(typeof run).toBe('function')
    })

    it('calls createProgram and parse', () => {
      const originalArgv = process.argv
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('process.exit called')
      })

      try {
        process.argv = ['node', 'deepnote', '--version']
        // run() will call process.exit when displaying version
        expect(() => run()).toThrow('process.exit called')
        // Verify process.exit was called with 0 (success)
        expect(exitSpy).toHaveBeenCalledWith(0)
      } finally {
        process.argv = originalArgv
        exitSpy.mockRestore()
      }
    })
  })

  describe('help text', () => {
    it('completion command shows installation help', () => {
      const program = createProgram()
      const completionCmd = program.commands.find(cmd => cmd.name() === 'completion')

      // The helpInformation includes the afterHelp callback output
      const helpInfo = completionCmd?.helpInformation() ?? ''

      expect(helpInfo).toContain('bash')
      expect(helpInfo).toContain('zsh')
      expect(helpInfo).toContain('fish')
    })
  })

  describe('output format option', () => {
    it('errors when invalid output format is used with inspect', async () => {
      const program = createProgram()
      program.exitOverride()

      await expect(program.parseAsync(['inspect', 'test.deepnote', '-o', 'invalid'], { from: 'user' })).rejects.toThrow(
        'Invalid output format'
      )
    })

    it('errors when invalid output format is used with run', async () => {
      const program = createProgram()
      program.exitOverride()

      await expect(program.parseAsync(['run', 'test.deepnote', '-o', 'yaml'], { from: 'user' })).rejects.toThrow(
        'Invalid output format'
      )
    })

    it('errors when invalid output format is used with validate', async () => {
      const program = createProgram()
      program.exitOverride()

      // Validate only supports json
      await expect(program.parseAsync(['validate', 'test.deepnote', '-o', 'toon'], { from: 'user' })).rejects.toThrow(
        'Invalid output format'
      )
    })

    it('errors when invalid output format is used with notebooks rename', async () => {
      const program = createProgram()
      program.exitOverride()

      await expect(
        program.parseAsync(['notebooks', 'rename', 'notebook-id', 'New name', '-o', 'yaml'], { from: 'user' })
      ).rejects.toThrow('Invalid output format')
    })
  })

  describe('invalid option values', () => {
    it('exits with code 2 when invalid block type is used with cat', async () => {
      const program = createProgram()
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => {
        throw new Error(`process.exit called with ${code}`)
      })

      try {
        await expect(
          program.parseAsync(['cat', 'test.deepnote', '--type', 'invalid'], { from: 'user' })
        ).rejects.toThrow('process.exit called with 2')
        expect(exitSpy).toHaveBeenCalledWith(2)
      } finally {
        exitSpy.mockRestore()
      }
    })
  })
})

import type { Command } from 'commander'
import { FILTERABLE_BLOCK_TYPES } from './commands/cat'

/**
 * Generate shell completion script for the given shell.
 */
export function generateCompletionScript(shell: string, program: Command): string | null {
  const commands = program.commands.map(cmd => cmd.name()).filter(name => name !== 'help')

  switch (shell.toLowerCase()) {
    case 'bash':
      return generateBashCompletion(commands)
    case 'zsh':
      return generateZshCompletion(commands)
    case 'fish':
      return generateFishCompletion(commands)
    default:
      return null
  }
}

function generateBashCompletion(commands: string[]): string {
  const blockTypes = FILTERABLE_BLOCK_TYPES.join(' ')

  return `# Bash completion for deepnote CLI
# Add this to ~/.bashrc or ~/.bash_profile

_deepnote_completions() {
    local cur prev commands subcommand nested_subcommand word
    COMPREPLY=()
    cur="\${COMP_WORDS[COMP_CWORD]}"
    prev="\${COMP_WORDS[COMP_CWORD-1]}"
    commands="${commands.join(' ')} help"

    # Find the subcommand by scanning COMP_WORDS
    subcommand=""
    nested_subcommand=""
    for word in "\${COMP_WORDS[@]:1}"; do
        case "\${word}" in
            inspect|cat|run|open|schedule|validate|convert|split|completion|help|dag|stats|analyze|lint|show|vars|downstream|diff|integrations|pull|auth|notebooks|rename)
                if [[ -z "\${subcommand}" ]]; then
                    subcommand="\${word}"
                elif [[ "\${subcommand}" == "notebooks" && "\${word}" == "rename" ]]; then
                    nested_subcommand="\${word}"
                fi
                ;;
        esac
    done

    # Handle -o/--output option completion based on the subcommand
    if [[ "\${prev}" == "-o" || "\${prev}" == "--output" ]]; then
        if [[ "\${subcommand}" == "notebooks" && "\${nested_subcommand}" == "rename" ]]; then
            COMPREPLY=( $(compgen -W "json" -- "\${cur}") )
            return 0
        fi

        case "\${subcommand}" in
            inspect|run|analyze)
                COMPREPLY=( $(compgen -W "json toon llm" -- "\${cur}") )
                return 0
                ;;
            cat|open|validate|stats|lint|diff)
                COMPREPLY=( $(compgen -W "json llm" -- "\${cur}") )
                return 0
                ;;
            schedule)
                COMPREPLY=( $(compgen -W "json" -- "\${cur}") )
                return 0
                ;;
            show)
                COMPREPLY=( $(compgen -W "json dot llm" -- "\${cur}") )
                return 0
                ;;
            vars|downstream)
                COMPREPLY=( $(compgen -W "json llm" -- "\${cur}") )
                return 0
                ;;
            split)
                COMPREPLY=( $(compgen -d -- "\${cur}") )
                return 0
                ;;
        esac
    fi

    # Handle --type option completion for cat command
    if [[ "\${prev}" == "--type" ]]; then
        if [[ "\${subcommand}" == "cat" ]]; then
            COMPREPLY=( $(compgen -W "${blockTypes}" -- "\${cur}") )
            return 0
        fi
    fi

    # Handle -f/--format option completion for convert command
    if [[ "\${prev}" == "-f" || "\${prev}" == "--format" ]]; then
        if [[ "\${subcommand}" == "convert" ]]; then
            COMPREPLY=( $(compgen -W "jupyter percent quarto marimo" -- "\${cur}") )
            return 0
        fi
    fi

    # Handle --storage-mode option completion for detached cloud runs
    if [[ "\${prev}" == "--storage-mode" && "\${subcommand}" == "run" ]]; then
        COMPREPLY=( $(compgen -W "read-write readonly" -- "\${cur}") )
        return 0
    fi

    # Complete nested notebooks rename flags after positional arguments
    if [[ "\${subcommand}" == "notebooks" && "\${nested_subcommand}" == "rename" && "\${cur}" == -* ]]; then
        COMPREPLY=( $(compgen -W "-o --url --token --output" -- "\${cur}") )
        return 0
    fi

    case "\${prev}" in
        deepnote)
            COMPREPLY=( $(compgen -W "\${commands} --help --version --no-color --debug --quiet" -- "\${cur}") )
            return 0
            ;;
        inspect)
            # Complete -o/--output options and .deepnote files
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        cat)
            # Complete cat options and .deepnote files
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --notebook --type --tree" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        run)
            # Complete notebook files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "--python --cwd --notebook --block --input -i --list-inputs -o --output --dry-run --top --profile --open --cloud --notebook-id --out --storage-mode --timeout --push --yes --url --token" -- "\${cur}") )
            else
                # Enable extglob for pattern matching, restore original state after
                local _extglob_was_off=0
                shopt -q extglob || _extglob_was_off=1
                shopt -s extglob
                COMPREPLY=( $(compgen -f -X '!*.@(deepnote|ipynb|qmd|py)' -- "\${cur}") $(compgen -d -- "\${cur}") )
                (( _extglob_was_off )) && shopt -u extglob
            fi
            return 0
            ;;
        open)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "--domain -o --output" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        schedule)
            # Complete .deepnote files and scheduling flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "--hourly --daily --weekly --monthly --cron --at --timezone --notebook --token --url --no-create --open --remove --list --schedule-id --add --name --input -i --clear-inputs -o --output" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        validate)
            # Complete -o/--output options and .deepnote files
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        convert)
            # Complete convert options and supported file types
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output -n --name -f --format --open" -- "\${cur}") )
            elif [[ "\${prev}" == "-o" || "\${prev}" == "--output" || "\${prev}" == "-n" || "\${prev}" == "--name" ]]; then
                COMPREPLY=( $(compgen -f -- "\${cur}") $(compgen -d -- "\${cur}") )
            else
                # Enable extglob for pattern matching, restore original state after
                local _extglob_was_off=0
                shopt -q extglob || _extglob_was_off=1
                shopt -s extglob
                COMPREPLY=( $(compgen -f -X '!*.@(deepnote|ipynb|qmd|py)' -- "\${cur}") $(compgen -d -- "\${cur}") )
                (( _extglob_was_off )) && shopt -u extglob
            fi
            return 0
            ;;
        split)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --force" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        dag)
            COMPREPLY=( $(compgen -W "show vars downstream" -- "\${cur}") )
            return 0
            ;;
        show|vars|downstream)
            # Complete .deepnote files and flags for dag subcommands
            if [[ "\${cur}" == -* ]]; then
                if [[ "\${prev}" == "downstream" ]]; then
                    COMPREPLY=( $(compgen -W "-o --output --notebook --python -b --block" -- "\${cur}") )
                else
                    COMPREPLY=( $(compgen -W "-o --output --notebook --python" -- "\${cur}") )
                fi
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        stats)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --notebook" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        lint)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --notebook --python" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        analyze)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --notebook --python" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        diff)
            # Complete .deepnote files and flags
            if [[ "\${cur}" == -* ]]; then
                COMPREPLY=( $(compgen -W "-o --output --content" -- "\${cur}") )
            else
                COMPREPLY=( $(compgen -f -X '!*.deepnote' -- "\${cur}") $(compgen -d -- "\${cur}") )
            fi
            return 0
            ;;
        integrations)
            COMPREPLY=( $(compgen -W "pull auth" -- "\${cur}") )
            return 0
            ;;
        notebooks)
            COMPREPLY=( $(compgen -W "rename" -- "\${cur}") )
            return 0
            ;;
        rename)
            # Complete notebooks rename options
            if [[ "\${subcommand}" == "notebooks" || "\${subcommand}" == "rename" ]]; then
                if [[ "\${cur}" == -* ]]; then
                    COMPREPLY=( $(compgen -W "-o --url --token --output" -- "\${cur}") )
                fi
                return 0
            fi
            ;;
        pull)
            # Complete integrations pull options
            if [[ "\${subcommand}" == "integrations" || "\${subcommand}" == "pull" ]]; then
                if [[ "\${cur}" == -* ]]; then
                    COMPREPLY=( $(compgen -W "--url --token --file --env-file" -- "\${cur}") )
                else
                    COMPREPLY=( $(compgen -f -- "\${cur}") $(compgen -d -- "\${cur}") )
                fi
                return 0
            fi
            ;;
        auth)
            if [[ "\${subcommand}" == "integrations" || "\${subcommand}" == "auth" ]]; then
                if [[ "\${cur}" == -* ]]; then
                    COMPREPLY=( $(compgen -W "--file --env-file --domain --url --token" -- "\${cur}") )
                else
                    COMPREPLY=( $(compgen -f -- "\${cur}") $(compgen -d -- "\${cur}") )
                fi
                return 0
            fi
            ;;
        completion)
            COMPREPLY=( $(compgen -W "bash zsh fish" -- "\${cur}") )
            return 0
            ;;
        help)
            COMPREPLY=( $(compgen -W "\${commands}" -- "\${cur}") )
            return 0
            ;;
    esac

    # Default to file completion
    COMPREPLY=( $(compgen -f -- "\${cur}") )
}

complete -F _deepnote_completions deepnote
`
}

/** Command descriptions for zsh completions */
const zshCommandDescriptions: Record<string, string> = {
  cat: 'Display block contents from a .deepnote file',
  convert: 'Convert between notebook formats',
  diff: 'Compare two .deepnote files and show differences',
  inspect: 'Inspect and display metadata from a .deepnote file',
  run: 'Run a .deepnote file',
  open: 'Open a .deepnote file in Deepnote',
  schedule: 'Schedule recurring notebook runs in Deepnote Cloud',
  validate: 'Validate a .deepnote file against the schema',
  dag: 'Analyze block dependencies and variable flow',
  stats: 'Show statistics about a .deepnote file',
  analyze: 'Analyze a .deepnote file for quality, structure, and dependencies',
  lint: 'Check a .deepnote file for issues',
  split: 'Split multi-notebook file into separate files',
  completion: 'Generate shell completion scripts',
  integrations: 'Manage database integrations',
  notebooks: 'Manage notebooks in Deepnote Cloud',
}

function generateZshCompletion(commands: string[]): string {
  const blockTypes = FILTERABLE_BLOCK_TYPES.join(' ')

  // Build the commands array for zsh
  const commandEntries = commands
    .map(cmd => `        '${cmd}:${zshCommandDescriptions[cmd] ?? cmd}'`)
    .concat("        'help:Display help for command'")
    .join('\n')

  // Build the help subcommand completions
  const helpCommands = commands.join(' ')

  return `#compdef deepnote
# Zsh completion for deepnote CLI
# Add this to ~/.zshrc

_deepnote() {
    local -a commands
    commands=(
${commandEntries}
    )

    local -a global_options
    global_options=(
        '--help[Display help information]'
        '-h[Display help information]'
        '--version[Display the CLI version]'
        '-v[Display the CLI version]'
        '--no-color[Disable colored output]'
        '--debug[Show debug information]'
        '--quiet[Suppress non-essential output]'
        '-q[Suppress non-essential output]'
    )

    _arguments -C \\
        $global_options \\
        '1: :->command' \\
        '*:: :->args'

    case $state in
        command)
            _describe -t commands 'deepnote commands' commands
            ;;
        args)
            case $words[1] in
                inspect)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json toon llm)' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                cat)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '--notebook[Show only blocks from specified notebook]:notebook name:' \\
                        '--type[Filter blocks by type]:type:(${blockTypes})' \\
                        '--tree[Show structure only without block content]' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                run)
                    _arguments \\
                        '--python[Path to Python interpreter]:python path:_files' \\
                        '--cwd[Working directory for execution]:cwd path:_files -/' \\
                        '--notebook[Run only the specified notebook]:notebook name:' \\
                        '--block[Run only the specified block]:block id:' \\
                        '*'{-i,--input}'[Set input variable value]:key=value:' \\
                        '--list-inputs[List all input variables without running]' \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json toon llm)' \\
                        '--dry-run[Show what would be executed without running]' \\
                        '--top[Display resource usage during execution]' \\
                        '--profile[Show per-block timing and memory usage]' \\
                        '--open[Open the project in Deepnote Cloud after successful execution]' \\
                        '--cloud[Run the notebook in Deepnote Cloud and download the snapshot]' \\
                        '--notebook-id[Cloud notebook id to run (with --cloud)]:notebook id:' \\
                        '--out[Write the downloaded cloud snapshot to this path]:out path:_files' \\
                        '--storage-mode[Project-storage access for a detached cloud run]:mode:(read-write readonly)' \\
                        '--timeout[Max seconds to wait for a cloud run]:seconds:' \\
                        '--push[Push the local .deepnote blocks to the Deepnote notebook before running]' \\
                        '--yes[Skip the --push confirmation prompt]' \\
                        '--url[API base URL]:url:' \\
                        '--token[Bearer token for the Deepnote API]:token:' \\
                        '*:notebook file:_files -g "*.{deepnote,ipynb,qmd,py}"'
                    ;;
                open)
                    _arguments \\
                        '--domain[Deepnote domain]:domain:' \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                schedule)
                    _arguments \\
                        '--hourly[Run every hour]' \\
                        '--daily[Run every day]' \\
                        '--weekly[Run weekly on a weekday]:weekday:(Monday Tuesday Wednesday Thursday Friday Saturday Sunday)' \\
                        '--monthly[Run monthly on a day]:day:' \\
                        '--cron[Use a custom five-field cron expression]:cron expression:' \\
                        '--at[Time for daily, weekly, or monthly schedules]:time:' \\
                        '--timezone[IANA timezone]:timezone:' \\
                        '--notebook[Schedule a specific notebook]:notebook name:' \\
                        '--token[Bearer token for the Deepnote API]:token:' \\
                        '--url[API base URL]:url:' \\
                        '--no-create[Do not create a missing cloud project]' \\
                        '--open[Open the scheduled notebook in a browser]' \\
                        '--remove[Remove the notebook schedule]' \\
                        '--list[List the notebook schedules and their ids]' \\
                        '--schedule-id[Change or remove one schedule of the notebook]:schedule id:' \\
                        '--add[Add another schedule to the notebook]' \\
                        '--name[Name of the schedule]:name:' \\
                        '*'{-i,--input}'[Input value for the schedule runs]:key=value:' \\
                        '--clear-inputs[Remove the schedule input values]' \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json)' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                validate)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                convert)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output file or directory]:output path:_files' \\
                        '(-n --name)'{-n,--name}'[Project name for conversion]:project name:' \\
                        '(-f --format)'{-f,--format}'[Output format (jupyter, percent, quarto, marimo)]:format:(jupyter percent quarto marimo)' \\
                        '--open[Open the converted .deepnote file in Deepnote Cloud]' \\
                        '*:input file:_files -g "*.{deepnote,ipynb,qmd,py}"'
                    ;;
                split)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output directory]:output dir:_files -/' \\
                        '--force[Overwrite existing output files]' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                dag)
                    local -a subcommands
                    subcommands=(
                        'show:Show the dependency graph'
                        'vars:List variables defined and used by each block'
                        'downstream:Show blocks that need re-run if a block changes'
                    )
                    _arguments \\
                        '2: :->subcommand' \\
                        '*:: :->args'
                    case $state in
                        subcommand)
                            _describe -t subcommands 'dag subcommands' subcommands
                            ;;
                        args)
                            case $words[2] in
                                show)
                                    _arguments -C \\
                                        '(-o --output)'{-o,--output}'[Output format]:format:(json dot llm)' \\
                                        '--notebook[Analyze only a specific notebook]:notebook name:' \\
                                        '--python[Path to Python interpreter]:python path:_files' \\
                                        '*:deepnote file:_files -g "*.deepnote"'
                                    ;;
                                downstream)
                                    _arguments -C \\
                                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                                        '--notebook[Analyze only a specific notebook]:notebook name:' \\
                                        '--python[Path to Python interpreter]:python path:_files' \\
                                        '(-b --block)'{-b,--block}'[Block ID or label to analyze]:block:' \\
                                        '*:deepnote file:_files -g "*.deepnote"'
                                    ;;
                                *)
                                    _arguments -C \\
                                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                                        '--notebook[Analyze only a specific notebook]:notebook name:' \\
                                        '--python[Path to Python interpreter]:python path:_files' \\
                                        '*:deepnote file:_files -g "*.deepnote"'
                                    ;;
                            esac
                            ;;
                    esac
                    ;;
                stats)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '--notebook[Analyze only a specific notebook]:notebook name:' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                lint)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '--notebook[Lint only a specific notebook]:notebook name:' \\
                        '--python[Path to Python interpreter]:python path:_files' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                analyze)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json toon llm)' \\
                        '--notebook[Analyze only a specific notebook]:notebook name:' \\
                        '--python[Path to Python interpreter]:python path:_files' \\
                        '*:deepnote file:_files -g "*.deepnote"'
                    ;;
                diff)
                    _arguments \\
                        '(-o --output)'{-o,--output}'[Output format]:format:(json llm)' \\
                        '--content[Include content differences in output]' \\
                        '1:first deepnote file:_files -g "*.deepnote"' \\
                        '2:second deepnote file:_files -g "*.deepnote"'
                    ;;
                integrations)
                    local -a subcommands
                    subcommands=(
                        'pull:Pull integrations from Deepnote API and merge with local file'
                        'auth:Authenticate a big-query integration using Google OAuth'
                    )
                    # The outer '*:: :->args' re-bases $words, so the subcommand is argument 1 here, not 2.
                    _arguments \\
                        '1: :->subcommand' \\
                        '*:: :->args'
                    case $state in
                        subcommand)
                            _describe -t subcommands 'integrations subcommands' subcommands
                            ;;
                        args)
                            case $words[1] in
                                auth)
                                    _arguments \\
                                        '--url[API base URL]:url:' \\
                                        '--token[Bearer token for authentication]:token:' \\
                                        '--file[Path to integrations file]:file path:_files' \\
                                        '--env-file[Path to .env file for storing secrets]:env file path:_files' \\
                                        '--domain[Deepnote domain]:domain:'
                                    ;;
                                *)
                                    _arguments \\
                                        '--url[API base URL]:url:' \\
                                        '--token[Bearer token for authentication]:token:' \\
                                        '--file[Path to integrations file]:file path:_files' \\
                                        '--env-file[Path to .env file for storing secrets]:env file path:_files'
                                    ;;
                            esac
                            ;;
                    esac
                    ;;
                notebooks)
                    local -a subcommands
                    subcommands=(
                        'rename:Rename a notebook in Deepnote Cloud'
                    )
                    _arguments \\
                        '1: :->subcommand' \\
                        '*:: :->args'
                    case $state in
                        subcommand)
                            _describe -t subcommands 'notebooks subcommands' subcommands
                            ;;
                        args)
                            _arguments \\
                                '--url[Deepnote API base URL]:url:' \\
                                '--token[Deepnote API token]:token:' \\
                                '(-o --output)'{-o,--output}'[Output format]:format:(json)'
                            ;;
                    esac
                    ;;
                completion)
                    _arguments '1:shell:(bash zsh fish)'
                    ;;
                help)
                    _arguments "1:command:(${helpCommands})"
                    ;;
            esac
            ;;
    esac
}

_deepnote
`
}

/** Command descriptions for fish completions */
const fishCommandDescriptions: Record<string, string> = {
  cat: 'Display block contents from a .deepnote file',
  convert: 'Convert between notebook formats',
  diff: 'Compare two .deepnote files and show differences',
  inspect: 'Inspect and display metadata from a .deepnote file',
  run: 'Run a .deepnote file',
  open: 'Open a .deepnote file in Deepnote',
  schedule: 'Schedule recurring notebook runs in Deepnote Cloud',
  validate: 'Validate a .deepnote file against the schema',
  dag: 'Analyze block dependencies and variable flow',
  stats: 'Show statistics about a .deepnote file',
  analyze: 'Analyze a .deepnote file for quality, structure, and dependencies',
  lint: 'Check a .deepnote file for issues',
  split: 'Split multi-notebook file into separate files',
  completion: 'Generate shell completion scripts',
  integrations: 'Manage database integrations',
  notebooks: 'Manage notebooks in Deepnote Cloud',
}

function generateFishCompletion(commands: string[]): string {
  const blockTypes = FILTERABLE_BLOCK_TYPES.join(' ')

  // Build the command completions
  const commandCompletions = commands
    .map(cmd => `complete -c deepnote -n __fish_use_subcommand -a ${cmd} -d '${fishCommandDescriptions[cmd] ?? cmd}'`)
    .concat("complete -c deepnote -n __fish_use_subcommand -a help -d 'Display help for command'")
    .join('\n')

  // Build the help subcommand completions
  const helpCommands = commands.join(' ')

  return `# Fish completion for deepnote CLI
# Save to ~/.config/fish/completions/deepnote.fish

# Disable file completions by default
complete -c deepnote -f

# Global options
complete -c deepnote -l help -s h -d 'Display help information'
complete -c deepnote -l version -s v -d 'Display the CLI version'
complete -c deepnote -l no-color -d 'Disable colored output'
complete -c deepnote -l debug -d 'Show debug information'
complete -c deepnote -l quiet -s q -d 'Suppress non-essential output'

# Commands
${commandCompletions}

# inspect subcommand
complete -c deepnote -n '__fish_seen_subcommand_from inspect' -s o -l output -d 'Output format' -xa 'json toon llm'
complete -c deepnote -n '__fish_seen_subcommand_from inspect' -F -a '*.deepnote'

# cat subcommand
complete -c deepnote -n '__fish_seen_subcommand_from cat' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from cat' -l notebook -d 'Show only blocks from specified notebook'
complete -c deepnote -n '__fish_seen_subcommand_from cat' -l type -d 'Filter blocks by type' -xa '${blockTypes}'
complete -c deepnote -n '__fish_seen_subcommand_from cat' -l tree -d 'Show structure only without block content'
complete -c deepnote -n '__fish_seen_subcommand_from cat' -F -a '*.deepnote'

# run subcommand
complete -c deepnote -n '__fish_seen_subcommand_from run' -l python -d 'Path to Python interpreter'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l cwd -d 'Working directory for execution'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l notebook -d 'Run only the specified notebook'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l block -d 'Run only the specified block'
complete -c deepnote -n '__fish_seen_subcommand_from run' -s i -l input -d 'Set input variable value (can be repeated)'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l list-inputs -d 'List all input variables without running'
complete -c deepnote -n '__fish_seen_subcommand_from run' -s o -l output -d 'Output format' -xa 'json toon llm'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l dry-run -d 'Show what would be executed without running'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l top -d 'Display resource usage during execution'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l profile -d 'Show per-block timing and memory usage'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l open -d 'Open the project in Deepnote Cloud after successful execution'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l cloud -d 'Run the notebook in Deepnote Cloud and download the snapshot'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l notebook-id -d 'Cloud notebook id to run (with --cloud)'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l out -d 'Write the downloaded cloud snapshot to this path'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l storage-mode -a 'read-write readonly' -d 'Project-storage access for a detached cloud run'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l timeout -d 'Max seconds to wait for a cloud run'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l push -d 'Push the local .deepnote blocks to the Deepnote notebook before running'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l yes -d 'Skip the --push confirmation prompt'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l url -d 'API base URL'
complete -c deepnote -n '__fish_seen_subcommand_from run' -l token -d 'Bearer token for the Deepnote API'
complete -c deepnote -n '__fish_seen_subcommand_from run' -F -a '*.deepnote' -a '*.ipynb' -a '*.qmd' -a '*.py'

# open subcommand
complete -c deepnote -n '__fish_seen_subcommand_from open' -l domain -d 'Deepnote domain'
complete -c deepnote -n '__fish_seen_subcommand_from open' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from open' -F -a '*.deepnote'

# schedule subcommand
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l hourly -d 'Run every hour'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l daily -d 'Run every day'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l weekly -d 'Run weekly on a weekday' -xa 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l monthly -d 'Run monthly on a day'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l cron -d 'Use a custom five-field cron expression'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l at -d 'Time for daily, weekly, or monthly schedules'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l timezone -d 'IANA timezone'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l notebook -d 'Schedule a specific notebook'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l token -d 'Bearer token for the Deepnote API'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l url -d 'API base URL'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l no-create -d 'Do not create a missing cloud project'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l open -d 'Open the scheduled notebook in a browser'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l remove -d 'Remove the notebook schedule'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l list -d 'List the notebook schedules and their ids'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l schedule-id -d 'Change or remove one schedule of the notebook'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l add -d 'Add another schedule to the notebook'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l name -d 'Name of the schedule'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -s i -l input -d 'Input value for the schedule runs (can be repeated)'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -l clear-inputs -d 'Remove the schedule input values'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -s o -l output -d 'Output format' -xa 'json'
complete -c deepnote -n '__fish_seen_subcommand_from schedule' -F -a '*.deepnote'

# validate subcommand
complete -c deepnote -n '__fish_seen_subcommand_from validate' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from validate' -F -a '*.deepnote'

# convert subcommand
complete -c deepnote -n '__fish_seen_subcommand_from convert' -s o -l output -d 'Output file or directory'
complete -c deepnote -n '__fish_seen_subcommand_from convert' -s n -l name -d 'Project name for conversion'
complete -c deepnote -n '__fish_seen_subcommand_from convert' -s f -l format -d 'Output format' -xa 'jupyter percent quarto marimo'
complete -c deepnote -n '__fish_seen_subcommand_from convert' -l open -d 'Open the converted .deepnote file in Deepnote Cloud'
complete -c deepnote -n '__fish_seen_subcommand_from convert' -F -a '*.deepnote' -a '*.ipynb' -a '*.qmd' -a '*.py'

# split subcommand
complete -c deepnote -n '__fish_seen_subcommand_from split' -s o -l output -d 'Output directory'
complete -c deepnote -n '__fish_seen_subcommand_from split' -l force -d 'Overwrite existing output files'
complete -c deepnote -n '__fish_seen_subcommand_from split' -F -a '*.deepnote'

# dag subcommand
complete -c deepnote -n '__fish_seen_subcommand_from dag' -a show -d 'Show the dependency graph'
complete -c deepnote -n '__fish_seen_subcommand_from dag' -a vars -d 'List variables defined and used by each block'
complete -c deepnote -n '__fish_seen_subcommand_from dag' -a downstream -d 'Show blocks that need re-run if a block changes'
complete -c deepnote -n '__fish_seen_subcommand_from dag; and __fish_seen_subcommand_from show' -s o -l output -d 'Output format' -xa 'json dot llm'
complete -c deepnote -n '__fish_seen_subcommand_from dag; and not __fish_seen_subcommand_from show' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from dag' -l notebook -d 'Analyze only a specific notebook'
complete -c deepnote -n '__fish_seen_subcommand_from dag' -l python -d 'Path to Python interpreter'
complete -c deepnote -n '__fish_seen_subcommand_from dag; and __fish_seen_subcommand_from downstream' -s b -l block -d 'Block ID or label to analyze'
complete -c deepnote -n '__fish_seen_subcommand_from dag' -F -a '*.deepnote'

# stats subcommand
complete -c deepnote -n '__fish_seen_subcommand_from stats' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from stats' -l notebook -d 'Analyze only a specific notebook'
complete -c deepnote -n '__fish_seen_subcommand_from stats' -F -a '*.deepnote'

# lint subcommand
complete -c deepnote -n '__fish_seen_subcommand_from lint' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from lint' -l notebook -d 'Lint only a specific notebook'
complete -c deepnote -n '__fish_seen_subcommand_from lint' -l python -d 'Path to Python interpreter'
complete -c deepnote -n '__fish_seen_subcommand_from lint' -F -a '*.deepnote'

# analyze subcommand
complete -c deepnote -n '__fish_seen_subcommand_from analyze' -s o -l output -d 'Output format' -xa 'json toon llm'
complete -c deepnote -n '__fish_seen_subcommand_from analyze' -l notebook -d 'Analyze only a specific notebook'
complete -c deepnote -n '__fish_seen_subcommand_from analyze' -l python -d 'Path to Python interpreter'
complete -c deepnote -n '__fish_seen_subcommand_from analyze' -F -a '*.deepnote'

# diff subcommand
complete -c deepnote -n '__fish_seen_subcommand_from diff' -s o -l output -d 'Output format' -xa 'json llm'
complete -c deepnote -n '__fish_seen_subcommand_from diff' -l content -d 'Include content differences in output'
complete -c deepnote -n '__fish_seen_subcommand_from diff' -F -a '*.deepnote'

# integrations subcommand
complete -c deepnote -n '__fish_seen_subcommand_from integrations' -a pull -d 'Pull integrations from Deepnote API and merge with local file'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from pull' -l url -d 'API base URL'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from pull' -l token -d 'Bearer token for authentication'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from pull' -l file -d 'Path to integrations file' -F
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from pull' -l env-file -d 'Path to .env file for storing secrets' -F
complete -c deepnote -n '__fish_seen_subcommand_from integrations' -a auth -d 'Authenticate a big-query integration using Google OAuth'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l file -d 'Path to integrations file' -F
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l env-file -d 'Path to .env file for storing secrets' -F
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l domain -d 'Deepnote domain'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l url -d 'API base URL'
complete -c deepnote -n '__fish_seen_subcommand_from integrations; and __fish_seen_subcommand_from auth' -l token -d 'Bearer token for authentication'

# notebooks subcommand
complete -c deepnote -n '__fish_seen_subcommand_from notebooks' -a rename -d 'Rename a notebook in Deepnote Cloud'
complete -c deepnote -n '__fish_seen_subcommand_from notebooks; and __fish_seen_subcommand_from rename' -l url -d 'Deepnote API base URL'
complete -c deepnote -n '__fish_seen_subcommand_from notebooks; and __fish_seen_subcommand_from rename' -l token -d 'Deepnote API token'
complete -c deepnote -n '__fish_seen_subcommand_from notebooks; and __fish_seen_subcommand_from rename' -s o -l output -d 'Output format' -xa 'json'

# completion subcommand
complete -c deepnote -n '__fish_seen_subcommand_from completion' -a 'bash zsh fish'

# help subcommand
complete -c deepnote -n '__fish_seen_subcommand_from help' -a '${helpCommands}'
`
}

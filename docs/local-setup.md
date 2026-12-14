---
title: How to set up Deepnote locally
description: Learn how to work with Deepnote notebooks on your local machine using VS Code, Cursor, or custom implementations.
noIndex: false
noContent: false
---

# How to set up Deepnote locally

Deepnote notebooks can be used locally on your machine in several ways, each offering different levels of functionality and integration. This guide covers all available options for working with `.deepnote` files outside of the Deepnote cloud platform.

## Overview of local options

| Method                                        | Best For                  | Execution | Editing | Difficulty |
| --------------------------------------------- | ------------------------- | --------- | ------- | ---------- |
| **VS Code and Cursor extensions**             | Full-featured development | ✅        | ✅      | Easy       |
| **Deepnote CLI**                              | Scripting, CI, AI agents  | ✅        | ❌      | Easy       |
| **Deepnote Toolkit**                          | Custom implementations    | ✅        | ✅      | Advanced   |
| **Local Singleplayer <br></br>(coming soon)** | Local AI IDE              | ✅        | ✅      | Easy       |

## VS Code and Cursor extensions (recommended)

The **Deepnote extension** is available from the **VS Code Marketplace** and the **Open VSX Registry**. It supports local notebook editing and execution in VS Code and Cursor.

The editor feature claims in this guide apply only to VS Code and Cursor.

### Features

- **Full editing capabilities** - Edit code, markdown, and SQL blocks
- **Execute notebooks** - Run Python code and SQL queries locally
- **Database integrations** - Connect to PostgreSQL, BigQuery, Snowflake, and more
- **Multiple block types** - Work with code, SQL, markdown, and specialized blocks
- **Init notebooks** - Automatic initialization code execution
- **Secure credentials** - Encrypted storage using VS Code's SecretStorage API
- **Project explorer** - Browse and manage multiple notebooks

### Installation

Choose your editor and install the extension:

#### VS Code

- **[Install from VS Code Marketplace →](https://marketplace.visualstudio.com/items?itemName=Deepnote.vscode-deepnote)**
- Or use Quick Open: `Cmd+P` / `Ctrl+P` → `ext install Deepnote.vscode-deepnote`
- Requires VS Code 1.95.0 or higher

#### Cursor

- **[Install from Open VSX Registry →](https://open-vsx.org/extension/Deepnote/vscode-deepnote)**
- Or search for "Deepnote" in Cursor's extension marketplace

**Additional requirement**: Python 3.11 to 3.13 (the `deepnote-toolkit` version the extension installs supports Python up to 3.13)

### Getting started

1. **Open a folder** containing `.deepnote` project files
2. **Find the Deepnote icon** in the Activity Bar (sidebar)
3. **Click on a notebook** in the Deepnote Explorer to open it
4. **Select a Python kernel** when prompted
5. **Start coding!**

### Working with database integrations

Configure database connections for SQL blocks:

1. Open Command Palette (`Cmd+Shift+P` / `Ctrl+Shift+P`)
2. Run `Deepnote: Manage Integrations`
3. Add your database credentials (PostgreSQL, BigQuery, etc.)
4. Use SQL blocks in your notebooks with the configured integrations

**Security Note**: Credentials are securely stored using your editor's encrypted storage and never leave your machine.

### Example SQL block

```sql
-- Query your PostgreSQL database
SELECT * FROM users WHERE created_at > '2024-01-01'
LIMIT 100
```

Results are displayed as interactive tables that you can explore and export.

### Available commands

Open the Command Palette and type `Deepnote` to see all available commands:

- `Deepnote: New Project` / `Deepnote: New Notebook` - Create a project or a notebook
- `Deepnote: Import Notebook` - Import `.deepnote` files and Jupyter `.ipynb` notebooks
- `Deepnote: Select Interpreter for Notebook` - Choose the Python interpreter a notebook runs on
- `Deepnote: Manage Integrations` - Configure database connections
- `Deepnote: Add SQL Block`, `Add Chart Block`, `Add Agent Block`, `Add Input Block` and more - Add a block to the notebook
- `Deepnote: Open in Deepnote` - Upload the notebook to Deepnote Cloud and open it there
- `Deepnote: Enable Snapshots` / `Disable Snapshots` - Choose whether outputs go to separate snapshot files
- `Deepnote: Reveal in Explorer` - Show the active notebook in the Deepnote explorer

### Learn more

- [GitHub repository](https://github.com/deepnote/vscode-deepnote)
- [Architecture documentation](https://github.com/deepnote/vscode-deepnote/blob/main/specs/architecture.md)
- [Contributing guide](https://github.com/deepnote/vscode-deepnote/blob/main/CONTRIBUTING.md)

## Deepnote CLI

The **Deepnote CLI** runs, inspects, converts and validates `.deepnote` files from the terminal, mirrors a whole workspace to a local directory, and publishes apps and Streamlit apps to a project. It is the right tool when you want notebooks in scripts, cron jobs, CI or AI agent workflows rather than in an editor.

It also pairs well with terminal AI agents such as Claude Code or Codex CLI. Run `deepnote install-skills` to give the agent the `.deepnote` format and CLI reference; the agent then edits `.deepnote` files directly and uses `deepnote lint`, `deepnote run` and `-o llm` output to check its work. Agents that look up skills by themselves, such as Claude Code and Cursor, pick the skill up from their skills directory. For agents that read one instructions file instead, such as Codex, Gemini CLI and GitHub Copilot, the command also writes a pointer to the skill into that file (`AGENTS.md`, `GEMINI.md` or `.github/copilot-instructions.md`), so keep that file where the agent reads it.

```bash
npm install -g @deepnote/cli

# Run a notebook locally
deepnote run my-project.deepnote

# Convert a Jupyter notebook to the Deepnote format
deepnote convert notebook.ipynb

# Mirror your workspace to ./workspace
deepnote sync ./workspace
```

The CLI does not edit notebooks; pair it with the VS Code extension or the Deepnote editor for that. See the [Deepnote CLI](/docs/deepnote-cli) page for installation, authentication and the full command list.

## Deepnote Toolkit (advanced)

The **Deepnote Toolkit** is a Python package that provides the underlying infrastructure for running Deepnote notebooks locally. This is an advanced option for developers who want to build custom implementations or deeply integrate Deepnote into their workflows.

### What is the Deepnote Toolkit?

The toolkit is the core Python package that powers Deepnote's execution environment. It includes:

- **Python kernel** with scientific computing libraries
- **SQL support** with query caching
- **Data visualization** (Altair, Plotly)
- **Streamlit apps** support with auto-reload
- **Language Server Protocol** integration
- **Git integration** with SSH/HTTPS authentication
- **Integration environment variables** management

### When to use the Toolkit

Consider using the Deepnote Toolkit if you:

- Want to build custom notebook execution environments
- Need to integrate Deepnote notebooks into existing Python applications
- Are developing extensions or tools for Deepnote
- Want full control over the execution environment
- Need to customize the notebook runtime behavior

### Installation

**Requirements:**

- Python 3.11 to 3.14
- Java 11 (for PySpark features)

**Install the toolkit:**

```bash
# Install with pip
pip install "deepnote-toolkit[server]"

# Or with Poetry
poetry add "deepnote-toolkit[server]"
```

### CLI quick start

The toolkit includes a command-line interface for running Jupyter servers:

```bash
# Start Jupyter server on default port (8888)
deepnote-toolkit server

# Start with custom configuration
deepnote-toolkit server --jupyter-port 9000

# View configuration
deepnote-toolkit config show

# Modify configuration
deepnote-toolkit config set server.jupyter_port 9000
```

**Security Warning**: The CLI will warn if Jupyter runs without authentication. This is intended for local development only. Set `DEEPNOTE_JUPYTER_TOKEN` for shared environments.

### Development setup

For developers who want to contribute or customize the toolkit, see the [Contributing Guide](https://github.com/deepnote/deepnote-toolkit/blob/main/CONTRIBUTING.md) for detailed setup instructions including Docker development.

### Advanced features

The toolkit provides access to advanced Deepnote features:

- **Query caching** - Automatic SQL query result caching
- **Data catalogs** - Integration with data catalog systems
- **Custom visualizations** - Build custom chart types
- **Streamlit integration** - Run Streamlit apps within notebooks
- **Feature flags** - Control feature availability

### Learn More

- [GitHub Repository](https://github.com/deepnote/deepnote-toolkit)
- [API Documentation](https://github.com/deepnote/deepnote-toolkit/tree/main/docs)
- [Contributing Guide](https://github.com/deepnote/deepnote-toolkit/blob/main/CONTRIBUTING.md)

## Local singleplayer (coming soon)

We're working on a **Local Singleplayer** experience that will provide a complete, standalone Deepnote environment running entirely on your local machine.

### Stay updated

Want to be notified when Local Singleplayer launches?

- Star the [Deepnote GitHub repository](https://github.com/deepnote/deepnote)
- Sign up for updates at [deepnote.com](https://deepnote.com)
- Join the discussion in [GitHub Discussions](https://github.com/deepnote/deepnote/discussions)

## Comparison matrix

### Feature Comparison

| Feature                     | VS Code and Cursor extensions                         | Deepnote CLI                                                                            | Deepnote Toolkit | Local Singleplayer\* |
| --------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------- | -------------------- |
| **View notebooks**          | ✅                                                    | ✅                                                                                      | ✅               | ✅                   |
| **Edit notebooks**          | ✅                                                    | ❌                                                                                      | ✅               | ✅                   |
| **Execute code**            | ✅                                                    | ✅                                                                                      | ✅               | ✅                   |
| **SQL blocks**              | ✅                                                    | ✅                                                                                      | ✅               | ✅                   |
| **Database integrations**   | ✅                                                    | ✅                                                                                      | ✅               | ✅                   |
| **Real-time collaboration** | ❌                                                    | ❌                                                                                      | ❌               | ❌                   |
| **Deepnote UI**             | ❌                                                    | ❌                                                                                      | ❌               | ✅                   |
| **Offline mode**            | ✅                                                    | ✅                                                                                      | ✅               | ✅                   |
| **Custom integrations**     | ⚠️ Limited                                            | ⚠️ Limited                                                                              | ✅               | ✅                   |
| **AI features**             | ⚠️ Agent blocks (OpenAI; other providers coming soon) | ⚠️ Agent blocks (OpenAI, Anthropic, or an OpenAI-compatible endpoint with tool calling) | ❌               | ✅                   |

\*Coming soon

## Getting help

If you encounter issues with any local setup option:

1. **Check the documentation** for the specific tool you're using
2. **Search existing issues** on the relevant GitHub repository
3. **Ask in GitHub Discussions** for community support
4. **Open an issue** with detailed information about your environment

### Useful links

- [Deepnote community](https://github.com/deepnote/deepnote/discussions)
- [Deepnote Documentation](https://deepnote.com/docs)
- [Deepnote CLI](/docs/deepnote-cli)
- [VS Code Extension Issues](https://github.com/deepnote/vscode-deepnote/issues)
- [Deepnote Toolkit Issues](https://github.com/deepnote/deepnote-toolkit/issues)

**Note**: This documentation covers open-source and local development options. For the full cloud-based Deepnote experience with real-time collaboration, AI features, and managed infrastructure, visit [deepnote.com](https://deepnote.com).

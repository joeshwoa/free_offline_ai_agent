# FreeAgent: Local AI Coding Agent for VS Code

FreeAgent is a local-only AI coding assistant that lives in your VS Code sidebar. It uses [Ollama](https://ollama.com) to run open-source models (like Qwen2.5-Coder) entirely on your machine.

**Features:**
- 🔒 **100% Local**: No data leaves your machine. Supports any Ollama model.
- 🛠️ **Agentic Tools**: Can read files, search project, edit files, and run terminal commands.
- 🚀 **Hardware Aware**: Automatically recommends models that fit your RAM (Low/Mid/High).
- 🔁 **Loop & Repair**: Automatically handles JSON errors and context limits.
- 🛡️ **Safe**: Requires approval for shell commands and file deletions by default.

## Installation

1. **Install Ollama**: Download from [ollama.com](https://ollama.com).
2. **Install Extension**: Load this extension directory in VS Code.
3. **Select Model**: Open the FreeAgent sidebar, click "Select Model". It will help you pull a recommended model.

## Usage

1. Open the sidebar (Robot icon).
2. Type a request: "Create a simple Python script to calculate fibonacci and run it."
3. Watch the agent think, call tools, and execute commands. 
   - *Note: You will be prompted to approve terminal commands.*

## Configuration

- `freeAgent.model`: The Ollama model tag to use.
- `freeAgent.autoRunCommands`: Set to `true` to skip confirmation for shell commands (Use with caution!).
- `freeAgent.confirmDeletes`: Set to `false` to skip trash confirmation.
- `freeAgent.showAllModels`: Show all Ollama models in picker, not just recommended ones.

## Development

1. Run `npm install`
2. Run `npm run compile` (or `watch`)
3. Press F5 to launch Extension Development Host.

## Architecture

FreeAgent uses a Webview-based sidebar for the UI and a TypeScript Agent Loop running in the Extension Host. 
- **Communication**: Sidebar <-> Extension via `postMessage`.
- **Inference**: Extension <-> Ollama via HTTP (localhost:11434).
- **Tools**: VS Code Native APIs (`workspace.fs`, `findFiles`) + Node `child_process`.

## Publishing to OpenVSX / VSCodium

To bundle for VSCodium:
1. `npm install -g @vscode/vsce`
2. `vsce package` -> Generates `.vsix`
3. Upload to [open-vsx.org](https://open-vsx.org).

## License

MIT

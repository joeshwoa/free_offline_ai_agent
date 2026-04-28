import * as vscode from 'vscode';
import { SidebarProvider } from './SidebarProvider';
import { ModelManager } from './ollama/ModelManager';
import { Agent } from './agent/Agent';
import { EditHistory } from './agent/EditHistory';
import { MemoryStore } from './agent/MemoryStore';
import { ChatStore } from './agent/ChatStore';
import { PendingEditsStore } from './agent/PendingEditsStore';
import { OllamaRuntimeManager } from './ollama/OllamaRuntimeManager';

export function activate(context: vscode.ExtensionContext) {
  const runtime = new OllamaRuntimeManager(context);

  const modelManager = new ModelManager();
  const editHistory = new EditHistory(context);
  const memoryStore = new MemoryStore(context);
  const pendingEdits = new PendingEditsStore(context);
  const chatStore = new ChatStore(context);

  const agent = new Agent(modelManager.getClient(), editHistory, memoryStore, pendingEdits);

  const sidebarProvider = new SidebarProvider(
    context.extensionUri,
    context,
    modelManager,
    agent,
    chatStore,
    pendingEdits,
    runtime
  );

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('freeAgentView', sidebarProvider)
  );

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.open', () => {
    vscode.commands.executeCommand('workbench.view.extension.freeAgent-sidebar');
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.selectModel', async () => {
    await runtime.ensureRuntime();
    const model = await modelManager.pickModel();
    if (model) {
      const ready = await modelManager.ensureModel(model);
      if (ready) {
        await vscode.workspace.getConfiguration('freeAgent').update('model', model, vscode.ConfigurationTarget.Global);
        vscode.window.showInformationMessage(`Selected model: ${model}`);
      }
    }
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.pullModel', async () => {
    await runtime.ensureRuntime();
    const modelName = await vscode.window.showInputBox({ prompt: 'Enter model name to pull (e.g. qwen2.5-coder:7b)' });
    if (modelName) await modelManager.pullModelUI(modelName);
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.updateModel', async () => {
    await runtime.ensureRuntime();
    const current = vscode.workspace.getConfiguration('freeAgent').get<string>('model');
    if (!current) return vscode.window.showErrorMessage('No model selected to update.');
    await modelManager.pullModelUI(current);
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.removeModel', async () => {
    await runtime.ensureRuntime();
    const client = modelManager.getClient();
    if (!await client.isRunning()) {
      vscode.window.showErrorMessage('Ollama is not running.');
      return;
    }
    const installed = await client.listModels();
    const selected = await vscode.window.showQuickPick(installed.map(m => m.name), { placeHolder: 'Select model to remove' });
    if (!selected) return;
    await client.deleteModel(selected);
    vscode.window.showInformationMessage(`Removed ${selected}`);
  }));

  // Runtime commands
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.runtime.restart', async () => {
    await runtime.restart();
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.runtime.stop', async () => {
    await runtime.stop();
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.runtime.checkUpdates', async () => {
    await runtime.checkUpdates();
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.runtime.showLogs', async () => {
    runtime.showLogs();
  }));

  // Pending edits commands
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.acceptEdit', async (editId: string) => {
    const edit = pendingEdits.get(editId);
    const target = pickWorkspaceFileToOpen(edit, 'after');
    await closeActiveFreeAgentPreview();
    if (target) await openWorkspaceFileBestEffort(target);
    pendingEdits.remove(editId);
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.rejectEdit', async (editId: string) => {
    const edit = pendingEdits.get(editId);
    if (!edit) return;

    // Revert the change
    try {
      await agent.revertPendingEdit(edit);
    } catch (e: any) {
      vscode.window.showErrorMessage(`Failed to revert edit: ${e.message}`);
      return;
    }
    const target = pickWorkspaceFileToOpen(edit, 'before');
    await closeActiveFreeAgentPreview();
    if (target) await openWorkspaceFileBestEffort(target);
    pendingEdits.remove(editId);
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.acceptAllEdits', async () => {
    // All applied, just clear
    pendingEdits.clear();
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.rejectAllEdits', async () => {
    const edits = pendingEdits.list(); // latest first usually? list() sorts ts desc
    // We should revert in reverse chronological order of application (newest first)?
    // list() is desc (newest first). Reverting newest first is correct for stacking edits.
    for (const e of edits) {
      try {
        await agent.revertPendingEdit(e);
      } catch (err: any) {
        vscode.window.showErrorMessage(`Failed to revert ${e.title}: ${err.message}`);
      }
    }
    pendingEdits.clear();
  }));

  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.continueAgent', async (chatId: string) => {
    sidebarProvider.continueChat(chatId);
  }));

  // Memory commands kept
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.clearGlobalMemory', async () => {
    await memoryStore.clearGlobal();
    vscode.window.showInformationMessage('Global memory cleared.');
  }));
  context.subscriptions.push(vscode.commands.registerCommand('freeAgent.clearWorkspaceMemory', async () => {
    await memoryStore.clearWorkspace();
    vscode.window.showInformationMessage('Workspace memory cleared.');
  }));

  // Initial status ping
  setTimeout(async () => {
    const model = vscode.workspace.getConfiguration('freeAgent').get<string>('model') || 'None';
    const online = await modelManager.getClient().isRunning();
    sidebarProvider.postStatus({ model, online });
  }, 600);

  context.subscriptions.push({ dispose: () => runtime.stop() });

  async function closeActiveFreeAgentPreview() {
    try {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (!tab) return;

      const input: any = (tab as any).input;
      const schemes: string[] = [];

      if (input && typeof input === 'object') {
        if (input.original?.scheme) schemes.push(String(input.original.scheme));
        if (input.modified?.scheme) schemes.push(String(input.modified.scheme));
        if (input.uri?.scheme) schemes.push(String(input.uri.scheme));
      }

      if (schemes.some(s => s === 'freeagent' || s === 'freeagent-pending')) {
        await vscode.window.tabGroups.close(tab);
      }
    } catch { }
  }

  function pickWorkspaceFileToOpen(edit: any, kind: 'before' | 'after'): string | undefined {
    if (!edit) return undefined;
    const map = kind === 'before' ? (edit.beforeByFsPath || {}) : (edit.afterByFsPath || {});
    for (const fsPath of Object.keys(map)) {
      const content = map[fsPath];
      if (content !== null) return fsPath;
    }
    const other = kind === 'before' ? (edit.afterByFsPath || {}) : (edit.beforeByFsPath || {});
    for (const fsPath of Object.keys(other)) {
      const content = other[fsPath];
      if (content !== null) return fsPath;
    }
    return undefined;
  }

  async function openWorkspaceFileBestEffort(fsPath: string) {
    try {
      const uri = vscode.Uri.file(fsPath);
      await vscode.commands.executeCommand('revealInExplorer', uri);
      await vscode.window.showTextDocument(uri, { preview: false });
    } catch { }
  }
}

export function deactivate() { }

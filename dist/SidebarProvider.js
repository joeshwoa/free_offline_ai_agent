"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.SidebarProvider = void 0;
const vscode = __importStar(require("vscode"));
const ModelCatalog_1 = require("./ollama/ModelCatalog");
const os = __importStar(require("os"));
class SidebarProvider {
    constructor(_extensionUri, _context, _modelManager, _agent, _chatStore, _pendingEdits, _runtime) {
        this._extensionUri = _extensionUri;
        this._context = _context;
        this._modelManager = _modelManager;
        this._agent = _agent;
        this._chatStore = _chatStore;
        this._pendingEdits = _pendingEdits;
        this._runtime = _runtime;
        this.activeChatId = "";
        this._pendingEdits.onDidChange(() => this.postPendingEdits());
    }
    getSystemRam() {
        return Math.round(os.totalmem() / (1024 * 1024 * 1024));
    }
    postStatus(status) {
        if (!this._view)
            return;
        this._view.webview.postMessage({ type: "status", value: status });
    }
    async continueChat(chatId) {
        const id = String(chatId || "");
        if (!id)
            return;
        await this.runAgent(id, "Continue.");
    }
    async resolveWebviewView(webviewView) {
        this._view = webviewView;
        webviewView.webview.options = {
            enableScripts: true,
            localResourceRoots: [this._extensionUri],
        };
        webviewView.webview.html = this._getHtmlForWebview(webviewView.webview);
        webviewView.webview.onDidReceiveMessage(async (data) => {
            switch (data.type) {
                case "ready":
                    await this.postInit();
                    await this.postPendingEdits();
                    break;
                case "onRequestModels": {
                    await this._runtime.ensureRuntime();
                    await this.postInit();
                    break;
                }
                case "onSetModelsDir": {
                    const picked = await vscode.window.showOpenDialog({
                        canSelectFiles: false,
                        canSelectFolders: true,
                        canSelectMany: false,
                        openLabel: "Use as models folder",
                    });
                    if (!picked?.[0])
                        return;
                    await vscode.workspace
                        .getConfiguration("freeAgent")
                        .update("modelsDir", picked[0].fsPath, vscode.ConfigurationTarget.Global);
                    await this._runtime.restart();
                    await this.postInit();
                    break;
                }
                case "onDeleteModelPicker": {
                    await this._runtime.ensureRuntime();
                    const client = this._modelManager.getClient();
                    if (!await client.isRunning()) {
                        vscode.window.showErrorMessage("Ollama is not running.");
                        return;
                    }
                    const installed = await client.listModels();
                    const selected = await vscode.window.showQuickPick(installed.map(m => m.name), {
                        placeHolder: "Select a model to delete",
                    });
                    if (!selected)
                        return;
                    const confirm = await vscode.window.showWarningMessage(`Delete model ${selected}?`, { modal: true }, "Delete", "Cancel");
                    if (confirm !== "Delete")
                        return;
                    await client.deleteModel(selected);
                    await this.postInit();
                    vscode.window.showInformationMessage(`Deleted model: ${selected}`);
                    break;
                }
                case "onSetModel": {
                    const model = String(data.value?.model || "");
                    if (!model)
                        return;
                    await this._runtime.ensureRuntime();
                    this._view?.webview.postMessage({ type: "timeline", value: "" });
                    const ok = await this._modelManager.ensureModelWithProgress(model, (p) => {
                        if (p?.pct !== undefined) {
                            this._view?.webview.postMessage({ type: "timeline", value: `Downloading ${model} ${p.pct}%` });
                            return;
                        }
                        if (p?.status) {
                            this._view?.webview.postMessage({ type: "timeline", value: `${model}: ${p.status}` });
                        }
                    });
                    if (!ok)
                        return;
                    await vscode.workspace.getConfiguration("freeAgent").update("model", model, vscode.ConfigurationTarget.Global);
                    await this.postInit();
                    this._view?.webview.postMessage({ type: "timeline", value: "" });
                    break;
                }
                case "onNewChat": {
                    const ws = this._chatStore.getWorkspacePath();
                    const thread = this._chatStore.createThread(ws, "New Chat");
                    this.activeChatId = thread.id;
                    await this.postInit();
                    await this.postThread(thread.id);
                    break;
                }
                case "onSelectChat":
                    await this.postThread(String(data.value || ""));
                    break;
                case "onDeleteChat":
                    this._chatStore.deleteThread(String(data.value || ""));
                    if (this.activeChatId === String(data.value || ""))
                        this.activeChatId = "";
                    await this.postInit();
                    break;
                case "onOpenSettings":
                    vscode.commands.executeCommand("workbench.action.openSettings", "@ext:freeagent.freeagent");
                    break;
                case "onAcceptEdit":
                    await vscode.commands.executeCommand("freeAgent.acceptEdit", String(data.value));
                    break;
                case "onRejectEdit":
                    await vscode.commands.executeCommand("freeAgent.rejectEdit", String(data.value));
                    break;
                case "onAcceptAllEdits":
                    await vscode.commands.executeCommand("freeAgent.acceptAllEdits");
                    break;
                case "onRejectAllEdits":
                    await vscode.commands.executeCommand("freeAgent.rejectAllEdits");
                    break;
                case "onViewEdit": {
                    const editId = String(data.value || "");
                    if (!editId)
                        return;
                    const edit = this._pendingEdits.get(editId);
                    if (!edit)
                        return;
                    const fsPaths = Array.from(new Set([
                        ...Object.keys(edit.beforeByFsPath || {}),
                        ...Object.keys(edit.afterByFsPath || {}),
                    ]));
                    if (!fsPaths.length)
                        return;
                    let fsPath = fsPaths[0];
                    if (fsPaths.length > 1) {
                        const picked = await vscode.window.showQuickPick(fsPaths.map(p => ({ label: vscode.workspace.asRelativePath(p), description: p })), { placeHolder: "Select file to view diff" });
                        if (!picked?.description)
                            return;
                        fsPath = picked.description;
                    }
                    const beforeUri = vscode.Uri.parse(`freeagent-pending:/before/${editId}?p=${encodeURIComponent(fsPath)}`);
                    const afterUri = vscode.Uri.parse(`freeagent-pending:/after/${editId}?p=${encodeURIComponent(fsPath)}`);
                    const title = `FreeAgent Pending: ${vscode.workspace.asRelativePath(fsPath)}`;
                    await vscode.commands.executeCommand("vscode.diff", beforeUri, afterUri, title);
                    break;
                }
                case "onUpdateConfig": {
                    const { key, value } = data.value || {};
                    if (!key)
                        return;
                    await vscode.workspace.getConfiguration("freeAgent").update(key, value, vscode.ConfigurationTarget.Global);
                    await this.postInit();
                    break;
                }
                case "onStop": {
                    this._agent.stop();
                    this._view?.webview.postMessage({ type: "timeline", value: "Stopping…" });
                    break;
                }
                case "onOpenFile": {
                    const p = String(data.value?.path || "");
                    if (!p)
                        return;
                    try {
                        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
                        const uri = root ? vscode.Uri.file(require('path').resolve(root, p)) : vscode.Uri.file(p);
                        await vscode.commands.executeCommand('revealInExplorer', uri);
                        await vscode.window.showTextDocument(uri, { preview: true });
                    }
                    catch { }
                    break;
                }
                case "onChat": {
                    const payload = data.value || {};
                    const { chatId, text, images } = payload;
                    if (chatId && (text || (images && images.length > 0))) {
                        await this.runAgent(String(chatId), String(text || ""), images);
                    }
                    break;
                }
            }
        });
    }
    async runAgent(chatId, text, images) {
        const config = vscode.workspace.getConfiguration("freeAgent");
        const model = config.get("model");
        if (!model) {
            vscode.window.showErrorMessage("No model selected. Please select a model.");
            return;
        }
        await this._runtime.ensureRuntime();
        const thread = this._chatStore.getThread(chatId);
        if (!thread) {
            vscode.window.showErrorMessage("Chat not found.");
            return;
        }
        this.activeChatId = chatId;
        this._view?.webview.postMessage({ type: "setRunning", value: true });
        this._view?.webview.postMessage({ type: "timeline", value: "Thinking…" });
        this._view?.webview.postMessage({ type: "activityReset" });
        // store user msg (real)
        this._chatStore.appendMessage(chatId, { role: "user", content: text, ts: Date.now(), images });
        this._view?.webview.postMessage({ type: "addMessage", value: { role: "user", content: text, images } });
        // assistant placeholder bubble
        this._view?.webview.postMessage({ type: "addMessage", value: { role: "assistant", content: "" } });
        try {
            // IMPORTANT: pass a copy of messages to the agent (do not allow internal retries to pollute saved chat)
            const workingHistory = thread.messages.map((m) => ({
                role: m.role,
                content: m.content,
                images: m.images
            }));
            const finalMsg = await this._agent.run(workingHistory, model, () => { }, (e) => {
                if (e?.type === 'activityStart') {
                    const meta = e.meta || {};
                    if (meta?.kind === 'stage' && meta?.stage === 'plan') {
                        this._view?.webview.postMessage({ type: 'timeline', value: 'Planning…' });
                    }
                    else if (meta?.kind === 'stage' && meta?.stage === 'execute') {
                        this._view?.webview.postMessage({ type: 'timeline', value: 'Working…' });
                    }
                    else if (meta?.kind === 'stage' && meta?.stage === 'verify') {
                        this._view?.webview.postMessage({ type: 'timeline', value: 'Verifying…' });
                    }
                    else if (e?.label) {
                        this._view?.webview.postMessage({ type: 'timeline', value: String(e.label) });
                    }
                    this._view?.webview.postMessage({ type: 'activityStart', value: e });
                }
                if (e?.type === 'activityEnd') {
                    this._view?.webview.postMessage({ type: 'activityEnd', value: e });
                }
            });
            this._view?.webview.postMessage({ type: "setLastAssistant", value: finalMsg });
            if (finalMsg !== "Stopped.") {
                this._chatStore.appendMessage(chatId, { role: "assistant", content: finalMsg, ts: Date.now() });
            }
            const pendingCount = this._pendingEdits.list().length;
            if (pendingCount > 0) {
                this._view?.webview.postMessage({ type: "timeline", value: `Edits staged • Review Accept/Reject` });
            }
            else {
                this._view?.webview.postMessage({ type: "timeline", value: "" });
            }
            if (thread.title === "New Chat" && text) {
                this._chatStore.renameThread(chatId, text.slice(0, 40));
                await this.postInit();
            }
        }
        catch (e) {
            const msg = `Error: ${e?.message ?? String(e)}`;
            this._view?.webview.postMessage({ type: "setLastAssistant", value: msg });
            this._chatStore.appendMessage(chatId, { role: "assistant", content: msg, ts: Date.now() });
        }
        finally {
            this._view?.webview.postMessage({ type: "setRunning", value: false });
            await this.postPendingEdits();
        }
    }
    async postInit() {
        if (!this._view)
            return;
        const config = vscode.workspace.getConfiguration("freeAgent");
        const model = config.get("model") || "";
        const interactionMode = config.get("interactionMode") || "code";
        const modelsDir = config.get("modelsDir") || "";
        const online = await this._modelManager.getClient().isRunning();
        let workspacePath = "";
        try {
            workspacePath = this._chatStore.getWorkspacePath();
        }
        catch { }
        const threads = workspacePath ? this._chatStore.listThreadsForWorkspace(workspacePath) : [];
        const activeChatId = this.activeChatId || threads[0]?.id || "";
        this.activeChatId = activeChatId;
        let installed = [];
        if (online) {
            try {
                const list = await this._modelManager.getClient().listModels();
                installed = list.map(m => m.name);
            }
            catch { }
        }
        const ram = this.getSystemRam();
        const recommended = ModelCatalog_1.ModelCatalog.getRecommended(ram);
        const selectedSpec = model ? ModelCatalog_1.ModelCatalog.getSpec(model) : undefined;
        this._view.webview.postMessage({
            type: "init",
            value: {
                status: { model, online, supportsVision: !!selectedSpec?.supportsVision },
                threads,
                activeChatId,
                interactionMode,
                modelsDir,
                models: {
                    installed,
                    recommended: recommended.map(r => ({ ...r, installed: installed.includes(r.id) })),
                    all: ModelCatalog_1.ModelCatalog.RECOMMENDED_MODELS
                }
            }
        });
        if (activeChatId)
            await this.postThread(activeChatId);
    }
    async postThread(chatId) {
        if (!this._view)
            return;
        const t = this._chatStore.getThread(chatId);
        if (!t)
            return;
        this.activeChatId = chatId;
        const visibleMessages = t.messages.filter((m) => {
            const role = String(m.role);
            const content = String(m.content ?? "").trim();
            if (role === "system" || role === "tool")
                return false;
            if (role === "user" && content.startsWith("TOOL_RESULT "))
                return false;
            // filter historical internal retry spam created by old agent logic:
            if (role === "user" && content.startsWith("Invalid JSON."))
                return false;
            if (role === "user" && content.startsWith("Continue. Output ONLY"))
                return false;
            // some models output tool JSON inside markdown:
            if (role === "assistant" && content.includes("Invalid JSON. Output ONLY"))
                return false;
            return true;
        });
        this._view.webview.postMessage({
            type: "loadChat",
            value: {
                id: t.id,
                title: t.title,
                messages: visibleMessages.map((m) => ({
                    role: m.role,
                    content: m.content,
                    ts: m.ts,
                    images: m.images
                }))
            }
        });
    }
    async postPendingEdits() {
        if (!this._view)
            return;
        const edits = this._pendingEdits.list();
        this._view.webview.postMessage({
            type: "pendingEdits",
            value: edits.map(e => ({
                id: e.id,
                title: e.title,
                type: e.type,
                files: e.files,
                diff: e.diffStat
            }))
        });
    }
    _getHtmlForWebview(webview) {
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, "media", "style.css"));
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, "media", "main.js"));
        const toolkitUri = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, "node_modules", "@vscode", "webview-ui-toolkit", "dist", "toolkit.js"));
        const codiconCss = webview.asWebviewUri(vscode.Uri.joinPath(this._extensionUri, "node_modules", "@vscode", "codicons", "dist", "codicon.css"));
        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="stylesheet" href="${codiconCss}">
  <link rel="stylesheet" href="${styleUri}">
  <script type="module" src="${toolkitUri}"></script>
  <script type="module" src="${scriptUri}"></script>
  <title>FreeAgent</title>
</head>
<body>
  <div class="root">
    <div class="header">
      <div class="header-left">
        <div class="app-title">FreeAgent</div>

        <div class="status-pill" id="status-pill" title="Runtime / Model">
          <span id="status-dot" class="dot offline"></span>
          <span id="status-model" class="status-model">Offline</span>
        </div>
      </div>

      <div class="header-right">
        <button class="icon-btn" id="new-chat-btn" title="New chat"><span class="codicon codicon-add"></span></button>
        <button class="icon-btn" id="delete-chat-btn" title="Delete chat"><span class="codicon codicon-trash"></span></button>
        <button class="icon-btn" id="settings-btn" title="Settings"><span class="codicon codicon-settings-gear"></span></button>
      </div>
    </div>

    <div class="chatbar">
      <button class="pill chat-pill" id="chat-pill" title="Switch chat">
        <span class="codicon codicon-comment-discussion"></span>
        <span id="chat-title" class="pill-label">New Chat</span>
        <span class="codicon codicon-chevron-down"></span>
      </button>
      <div id="chat-popover" class="popover hidden"></div>
    </div>

    <div id="chat-area" class="chat-area"></div>

    <div id="activity" class="activity hidden"></div>

    <div id="timeline" class="timeline"></div>

    <div id="pending-bar" class="pending-bar hidden">
      <div class="pending-summary" id="pending-summary">0 files +0 -0</div>
      <div class="pending-actions">
        <button class="btn ghost" id="reject-all-btn">Reject all</button>
        <button class="btn primary" id="accept-all-btn">Accept all</button>
      </div>
    </div>

    <div id="pending-list" class="pending-list hidden"></div>

    <div class="composer" id="composer">
      <div class="composer-inner">
        <div class="composer-toolbar">
          <button class="icon-btn" id="plus-btn" title="More"><span class="codicon codicon-add"></span></button>
          <div id="plus-popover" class="popover hidden"></div>

          <button class="pill" id="model-pill" title="Select model">
            <span class="codicon codicon-symbol-class"></span>
            <span id="model-pill-label" class="pill-label">Model</span>
            <span class="codicon codicon-chevron-down"></span>
          </button>
          <div id="model-popover" class="popover hidden"></div>

          <button class="pill" id="mode-pill" title="Interaction mode">
            <span class="codicon codicon-code"></span>
            <span id="mode-pill-label" class="pill-label">Code</span>
            <span class="codicon codicon-chevron-down"></span>
          </button>
          <div id="mode-popover" class="popover hidden"></div>
        </div>

        <div class="composer-inputrow">
          <textarea id="chat-input" class="input" placeholder="Ask anything (⌘⏎ to send)"></textarea>
          <button id="send-btn" class="send-btn" title="Send"><span class="codicon codicon-send"></span></button>
        </div>
      </div>

      <div id="attachment-strip" class="attachment-strip hidden"></div>
    </div>

    <input type="file" id="file-input" class="hidden-input" />
    <input type="file" id="image-input" class="hidden-input" accept="image/*" />
  </div>
</body>
</html>`;
    }
}
exports.SidebarProvider = SidebarProvider;
//# sourceMappingURL=SidebarProvider.js.map
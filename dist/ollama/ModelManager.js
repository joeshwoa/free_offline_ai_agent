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
exports.ModelManager = void 0;
const os = __importStar(require("os"));
const vscode = __importStar(require("vscode"));
const cp = __importStar(require("child_process"));
const OllamaClient_1 = require("./OllamaClient");
const ModelCatalog_1 = require("./ModelCatalog");
class ModelManager {
    constructor() {
        this.client = new OllamaClient_1.OllamaClient();
    }
    getClient() {
        return this.client;
    }
    ramGB() {
        return Math.round(os.totalmem() / (1024 ** 3));
    }
    // Try to start Ollama automatically (best effort)
    async ensureOllamaRunning() {
        if (await this.client.isRunning())
            return true;
        const config = vscode.workspace.getConfiguration("freeAgent");
        const autoStart = config.get("autoStartOllama", true);
        if (!autoStart)
            return false;
        // macOS: try launching the Ollama app
        try {
            if (process.platform === 'darwin') {
                cp.spawn('open', ['-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref();
            }
            else {
                // fallback: try starting server if ollama CLI exists
                cp.spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' }).unref();
            }
        }
        catch { }
        // wait for server
        for (let i = 0; i < 12; i++) {
            await new Promise(r => setTimeout(r, 500));
            if (await this.client.isRunning())
                return true;
        }
        return false;
    }
    getRecommendedCatalog() {
        const gb = this.ramGB();
        const showAll = vscode.workspace.getConfiguration("freeAgent").get("showAllModels", false);
        // default: only show models that fit RAM
        const filtered = ModelCatalog_1.ModelCatalog.RECOMMENDED_MODELS.filter(m => showAll ? TrueOrFits(m, gb) : Fits(m, gb));
        // Always show small coder models on low RAM
        return filtered;
        function Fits(m, gb) { return m.recommendRam <= gb; }
        function TrueOrFits(m, gb) { return true; }
    }
    async pickModel() {
        const ok = await this.ensureOllamaRunning();
        if (!ok) {
            const action = await vscode.window.showErrorMessage("Ollama is not running or not installed.", "Install Ollama", "Retry");
            if (action === "Install Ollama") {
                vscode.env.openExternal(vscode.Uri.parse("https://ollama.com"));
                return undefined;
            }
            if (action === "Retry")
                return this.pickModel();
            return undefined;
        }
        const installed = await this.client.listModels();
        const installedNames = new Set(installed.map(m => m.name));
        const gb = this.ramGB();
        const showAll = vscode.workspace.getConfiguration("freeAgent").get("showAllModels", false);
        const catalog = showAll ? ModelCatalog_1.ModelCatalog.RECOMMENDED_MODELS : ModelCatalog_1.ModelCatalog.RECOMMENDED_MODELS.filter(m => m.recommendRam <= gb);
        const items = [];
        if (installed.length) {
            items.push({ label: "Installed", kind: vscode.QuickPickItemKind.Separator });
            installed.forEach(m => {
                items.push({
                    label: m.name,
                    description: `Installed • ${(m.size / 1e9).toFixed(1)} GB`,
                    detail: "Click to use",
                });
            });
        }
        const missing = catalog.filter(m => !installedNames.has(m.id));
        if (missing.length) {
            items.push({ label: "Recommended / Catalog (will download)", kind: vscode.QuickPickItemKind.Separator });
            missing.forEach(m => {
                items.push({
                    label: m.id,
                    description: `${m.family} • ${m.recommendRam}GB RAM min • ${m.supportsVision ? "Vision" : "Text"}`,
                    detail: m.description || "",
                });
            });
        }
        items.push({ label: "Custom...", description: "Enter any Ollama model tag manually" });
        const selected = await vscode.window.showQuickPick(items, {
            placeHolder: `Select a model (RAM detected: ~${gb}GB)`,
        });
        if (!selected)
            return undefined;
        if (selected.label === "Custom...") {
            return await vscode.window.showInputBox({
                prompt: "Enter model tag (e.g. qwen2.5-coder:7b)",
                placeHolder: "model:tag",
            });
        }
        return selected.label;
    }
    async ensureModel(modelName) {
        const installed = await this.client.listModels();
        if (installed.some(m => m.name === modelName))
            return true;
        const ans = await vscode.window.showInformationMessage(`Model ${modelName} is not installed. Download it now?`, "Download", "Cancel");
        if (ans !== "Download")
            return false;
        return await this.pullModelUI(modelName);
    }
    async ensureModelWithProgress(modelName, onProgress) {
        const installed = await this.client.listModels();
        if (installed.some(m => m.name === modelName))
            return true;
        const ans = await vscode.window.showInformationMessage(`Model ${modelName} is not installed. Download it now?`, "Download", "Cancel");
        if (ans !== "Download")
            return false;
        return await this.pullModelUI(modelName, onProgress);
    }
    async pullModelUI(modelName, onProgress) {
        const ok = await this.ensureOllamaRunning();
        if (!ok) {
            vscode.window.showErrorMessage("Ollama is not running.");
            return false;
        }
        return await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Downloading ${modelName}`,
            cancellable: true,
        }, async (progress) => {
            try {
                let lastPct = 0;
                await this.client.pullModel(modelName, (status) => {
                    if (status?.status === "downloading" && status.total && status.completed) {
                        const pct = Math.round((status.completed / status.total) * 100);
                        if (pct > lastPct) {
                            progress.report({ message: `${pct}%`, increment: pct - lastPct });
                            onProgress?.({ pct });
                            lastPct = pct;
                        }
                    }
                    else if (status?.status) {
                        progress.report({ message: String(status.status) });
                        onProgress?.({ status: String(status.status) });
                    }
                });
                vscode.window.showInformationMessage(`Model ready: ${modelName}`);
                return true;
            }
            catch (e) {
                vscode.window.showErrorMessage(`Failed to download ${modelName}: ${e?.message ?? String(e)}`);
                return false;
            }
        });
    }
}
exports.ModelManager = ModelManager;
//# sourceMappingURL=ModelManager.js.map
import * as os from 'os';
import * as vscode from 'vscode';
import * as cp from 'child_process';
import { OllamaClient } from './OllamaClient';
import { ModelCatalog, ModelSpec } from './ModelCatalog';

export class ModelManager {
  private client: OllamaClient;

  constructor() {
    this.client = new OllamaClient();
  }

  public getClient(): OllamaClient {
    return this.client;
  }

  private ramGB(): number {
    return Math.round(os.totalmem() / (1024 ** 3));
  }

  // Try to start Ollama automatically (best effort)
  public async ensureOllamaRunning(): Promise<boolean> {
    if (await this.client.isRunning()) return true;

    const config = vscode.workspace.getConfiguration("freeAgent");
    const autoStart = config.get<boolean>("autoStartOllama", true);
    if (!autoStart) return false;

    // macOS: try launching the Ollama app
    try {
      if (process.platform === 'darwin') {
        cp.spawn('open', ['-a', 'Ollama'], { detached: true, stdio: 'ignore' }).unref();
      } else {
        // fallback: try starting server if ollama CLI exists
        cp.spawn('ollama', ['serve'], { detached: true, stdio: 'ignore' }).unref();
      }
    } catch { }

    // wait for server
    for (let i = 0; i < 12; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (await this.client.isRunning()) return true;
    }
    return false;
  }

  public getRecommendedCatalog(): ModelSpec[] {
    const gb = this.ramGB();
    const showAll = vscode.workspace.getConfiguration("freeAgent").get<boolean>("showAllModels", false);

    // default: only show models that fit RAM
    const filtered = ModelCatalog.RECOMMENDED_MODELS.filter(m => showAll ? TrueOrFits(m, gb) : Fits(m, gb));

    // Always show small coder models on low RAM
    return filtered;

    function Fits(m: ModelSpec, gb: number) { return m.recommendRam <= gb; }
    function TrueOrFits(m: ModelSpec, gb: number) { return true; }
  }

  public async pickModel(): Promise<string | undefined> {
    const ok = await this.ensureOllamaRunning();
    if (!ok) {
      const action = await vscode.window.showErrorMessage(
        "Ollama is not running or not installed.",
        "Install Ollama", "Retry"
      );
      if (action === "Install Ollama") {
        vscode.env.openExternal(vscode.Uri.parse("https://ollama.com"));
        return undefined;
      }
      if (action === "Retry") return this.pickModel();
      return undefined;
    }

    const installed = await this.client.listModels();
    const installedNames = new Set(installed.map(m => m.name));

    const gb = this.ramGB();
    const showAll = vscode.workspace.getConfiguration("freeAgent").get<boolean>("showAllModels", false);

    const catalog = showAll ? ModelCatalog.RECOMMENDED_MODELS : ModelCatalog.RECOMMENDED_MODELS.filter(m => m.recommendRam <= gb);

    const items: vscode.QuickPickItem[] = [];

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
    if (!selected) return undefined;

    if (selected.label === "Custom...") {
      return await vscode.window.showInputBox({
        prompt: "Enter model tag (e.g. qwen2.5-coder:7b)",
        placeHolder: "model:tag",
      });
    }

    return selected.label;
  }

  public async ensureModel(modelName: string): Promise<boolean> {
    const installed = await this.client.listModels();
    if (installed.some(m => m.name === modelName)) return true;

    const ans = await vscode.window.showInformationMessage(
      `Model ${modelName} is not installed. Download it now?`,
      "Download", "Cancel"
    );
    if (ans !== "Download") return false;

    return await this.pullModelUI(modelName);
  }

  public async ensureModelWithProgress(
    modelName: string,
    onProgress?: (p: { pct?: number; status?: string }) => void
  ): Promise<boolean> {
    const installed = await this.client.listModels();
    if (installed.some(m => m.name === modelName)) return true;
    const ans = await vscode.window.showInformationMessage(
      `Model ${modelName} is not installed. Download it now?`,
      "Download", "Cancel"
    );
    if (ans !== "Download") return false;
    return await this.pullModelUI(modelName, onProgress);
  }

  public async pullModelUI(
    modelName: string,
    onProgress?: (p: { pct?: number; status?: string }) => void
  ): Promise<boolean> {
    const ok = await this.ensureOllamaRunning();
    if (!ok) {
      vscode.window.showErrorMessage("Ollama is not running.");
      return false;
    }

    return await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `Downloading ${modelName}`,
        cancellable: true,
      },
      async (progress) => {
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
            } else if (status?.status) {
              progress.report({ message: String(status.status) });
              onProgress?.({ status: String(status.status) });
            }
          });
          vscode.window.showInformationMessage(`Model ready: ${modelName}`);
          return true;
        } catch (e: any) {
          vscode.window.showErrorMessage(`Failed to download ${modelName}: ${e?.message ?? String(e)}`);
          return false;
        }
      }
    );
  }
}

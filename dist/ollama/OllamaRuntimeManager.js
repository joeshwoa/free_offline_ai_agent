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
exports.OllamaRuntimeManager = void 0;
const vscode = __importStar(require("vscode"));
const http = __importStar(require("http"));
const https = __importStar(require("https"));
const cp = __importStar(require("child_process"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const AdmZip = require("adm-zip");
const tar = __importStar(require("tar"));
const RuntimeCatalog_1 = require("./RuntimeCatalog");
class OllamaRuntimeManager {
    constructor(context) {
        this.context = context;
        this.proc = null;
        this.output = vscode.window.createOutputChannel('FreeAgent Runtime');
        this.rootDir = path.join(context.globalStorageUri.fsPath, 'freeagent-runtime');
        this.metaPath = path.join(this.rootDir, 'runtime.json');
        fs.mkdirSync(this.rootDir, { recursive: true });
    }
    showLogs() {
        this.output.show(true);
    }
    async isRunning() {
        return new Promise(resolve => {
            const req = http.get('http://127.0.0.1:11434/api/tags', res => resolve(res.statusCode === 200));
            req.on('error', () => resolve(false));
            req.end();
        });
    }
    localBinPath() {
        const ext = os.platform() === 'win32' ? '.exe' : '';
        return path.join(this.rootDir, `ollama${ext}`);
    }
    async ollamaInPath() {
        return new Promise(resolve => {
            const child = cp.spawn('ollama', ['--version'], { stdio: 'ignore' });
            child.on('error', () => resolve(false));
            child.on('exit', code => resolve(code === 0));
        });
    }
    spawnServe(bin) {
        return new Promise(resolve => {
            try {
                const config = vscode.workspace.getConfiguration('freeAgent');
                const modelsDir = config.get('modelsDir') || '';
                const env = { ...process.env };
                if (modelsDir)
                    env.OLLAMA_MODELS = modelsDir;
                this.output.appendLine(`[runtime] starting: ${bin} serve`);
                const child = cp.spawn(bin, ['serve'], {
                    detached: true,
                    stdio: ['ignore', 'pipe', 'pipe'],
                    env,
                });
                this.proc = child;
                child.stdout?.on('data', d => this.output.append(d.toString()));
                child.stderr?.on('data', d => this.output.append(d.toString()));
                child.on('error', (e) => {
                    this.output.appendLine(`[runtime] spawn error: ${e.message}`);
                    resolve(false);
                });
                (async () => {
                    for (let i = 0; i < 24; i++) {
                        await new Promise(r => setTimeout(r, 500));
                        if (await this.isRunning()) {
                            this.output.appendLine('[runtime] Ollama is responding on 11434');
                            resolve(true);
                            return;
                        }
                    }
                    resolve(false);
                })();
            }
            catch (e) {
                this.output.appendLine(`[runtime] exception: ${e?.message ?? String(e)}`);
                resolve(false);
            }
        });
    }
    async stop() {
        if (!this.proc)
            return;
        this.output.appendLine('[runtime] stopping');
        try {
            this.proc.kill();
        }
        catch { }
        this.proc = null;
    }
    async restart() {
        await this.stop();
        return this.ensureRuntime();
    }
    async ensureRuntime() {
        if (await this.isRunning())
            return true;
        const config = vscode.workspace.getConfiguration('freeAgent');
        const autoStart = config.get('autoStartOllama', true);
        if (autoStart && await this.ollamaInPath()) {
            return this.spawnServe('ollama');
        }
        const local = this.localBinPath();
        if (fs.existsSync(local)) {
            if (os.platform() !== 'win32') {
                try {
                    fs.chmodSync(local, 0o755);
                }
                catch { }
            }
            return this.spawnServe(local);
        }
        const choice = await vscode.window.showInformationMessage('FreeAgent needs a local runtime (Ollama) to run models offline. Download it now? (hundreds of MB)', { modal: true }, 'Download', 'Cancel', 'Learn more');
        if (choice === 'Learn more') {
            await vscode.env.openExternal(vscode.Uri.parse('https://ollama.com/download'));
            return false;
        }
        if (choice !== 'Download')
            return false;
        const ok = await this.downloadAndInstall();
        if (!ok)
            return false;
        return this.spawnServe(this.localBinPath());
    }
    async checkUpdates() {
        const rel = await this.fetchLatestRelease().catch(() => undefined);
        if (!rel) {
            vscode.window.showErrorMessage('Could not check updates (GitHub API failed).');
            return;
        }
        const installed = this.readMeta()?.version ?? 'none';
        const latest = rel.tag_name;
        const ans = await vscode.window.showInformationMessage(`Runtime version installed: ${installed}\nLatest available: ${latest}\n\nUpdate now?`, { modal: true }, 'Update', 'Cancel');
        if (ans !== 'Update')
            return;
        await this.downloadAndInstall();
        vscode.window.showInformationMessage('Runtime updated. Run “FreeAgent: Runtime Restart”.');
    }
    readMeta() {
        try {
            if (!fs.existsSync(this.metaPath))
                return undefined;
            return JSON.parse(fs.readFileSync(this.metaPath, 'utf8'));
        }
        catch {
            return undefined;
        }
    }
    writeMeta(meta) {
        fs.writeFileSync(this.metaPath, JSON.stringify(meta, null, 2), 'utf8');
    }
    async downloadAndInstall() {
        return vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: 'Downloading FreeAgent Runtime (Ollama)...',
            cancellable: true,
        }, async (progress, token) => {
            try {
                const rel = await this.fetchLatestRelease();
                const target = RuntimeCatalog_1.RuntimeCatalog.target();
                const asset = RuntimeCatalog_1.RuntimeCatalog.pickAsset(rel.assets, target);
                if (!asset) {
                    throw new Error(`No matching Ollama asset for ${target.platform}/${target.arch}.`);
                }
                const tmpPath = path.join(this.rootDir, 'download.tmp');
                await this.downloadFile(asset.browser_download_url, tmpPath, progress, token);
                if (token.isCancellationRequested)
                    return false;
                await this.installFromDownloaded(tmpPath, asset.name, progress);
                try {
                    fs.unlinkSync(tmpPath);
                }
                catch { }
                this.writeMeta({
                    version: rel.tag_name,
                    installedAt: new Date().toISOString(),
                    platform: target.platform,
                    arch: target.arch,
                    asset: asset.name,
                });
                vscode.window.showInformationMessage(`Runtime installed: ${rel.tag_name}`);
                return true;
            }
            catch (e) {
                const msg = e?.message ?? String(e);
                vscode.window.showErrorMessage(`Runtime download failed: ${msg}`);
                const btn = await vscode.window.showInformationMessage('Open Ollama download page?', 'Open');
                if (btn === 'Open')
                    vscode.env.openExternal(vscode.Uri.parse('https://ollama.com/download'));
                return false;
            }
        });
    }
    async installFromDownloaded(filePath, assetName, progress) {
        progress.report({ message: `Installing (${assetName})...` });
        const local = this.localBinPath();
        try {
            if (fs.existsSync(local))
                fs.unlinkSync(local);
        }
        catch { }
        const lower = assetName.toLowerCase();
        if (lower.endsWith('.zip')) {
            const zip = new AdmZip(filePath);
            const entries = zip.getEntries();
            const wanted = os.platform() === 'win32'
                ? entries.find(e => /ollama\.exe$/i.test(e.entryName))
                : entries.find(e => /(^|\/)ollama$/i.test(e.entryName));
            if (!wanted)
                throw new Error('Zip did not contain expected ollama binary.');
            fs.writeFileSync(local, wanted.getData());
            if (os.platform() !== 'win32')
                fs.chmodSync(local, 0o755);
            return;
        }
        if (lower.endsWith('.tgz') || lower.endsWith('.tar.gz')) {
            const tmpDir = path.join(this.rootDir, 'extract');
            fs.rmSync(tmpDir, { recursive: true, force: true });
            fs.mkdirSync(tmpDir, { recursive: true });
            await tar.x({ file: filePath, cwd: tmpDir });
            const wantedName = os.platform() === 'win32' ? 'ollama.exe' : 'ollama';
            const found = this.findFileRecursive(tmpDir, wantedName);
            if (!found)
                throw new Error('Archive did not contain expected ollama binary.');
            fs.copyFileSync(found, local);
            if (os.platform() !== 'win32')
                fs.chmodSync(local, 0o755);
            fs.rmSync(tmpDir, { recursive: true, force: true });
            return;
        }
        // raw binary case
        fs.copyFileSync(filePath, local);
        if (os.platform() !== 'win32')
            fs.chmodSync(local, 0o755);
    }
    findFileRecursive(dir, fileName) {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
            const p = path.join(dir, e.name);
            if (e.isFile() && e.name === fileName)
                return p;
            if (e.isDirectory()) {
                const r = this.findFileRecursive(p, fileName);
                if (r)
                    return r;
            }
        }
        return undefined;
    }
    async fetchLatestRelease() {
        const url = 'https://api.github.com/repos/ollama/ollama/releases/latest';
        const json = await this.fetchJson(url);
        return json;
    }
    fetchJson(url) {
        return new Promise((resolve, reject) => {
            https
                .get(url, { headers: { 'User-Agent': 'FreeAgent', Accept: 'application/vnd.github+json' } }, (res) => {
                let data = '';
                res.on('data', (c) => (data += c));
                res.on('end', () => {
                    try {
                        resolve(JSON.parse(data));
                    }
                    catch (e) {
                        reject(e);
                    }
                });
            })
                .on('error', reject);
        });
    }
    downloadFile(url, dest, progress, token) {
        const doGet = (u, resolve, reject) => {
            https
                .get(u, { headers: { 'User-Agent': 'FreeAgent' } }, (res) => {
                const sc = res.statusCode ?? 0;
                // redirects
                if ([301, 302, 303, 307, 308].includes(sc) && res.headers.location) {
                    doGet(res.headers.location, resolve, reject);
                    return;
                }
                if (sc >= 400) {
                    reject(new Error(`Download failed HTTP ${sc}`));
                    return;
                }
                const total = parseInt(String(res.headers['content-length'] ?? '0'), 10) || 0;
                let done = 0;
                const file = fs.createWriteStream(dest);
                res.on('data', (chunk) => {
                    if (token.isCancellationRequested) {
                        try {
                            file.close();
                        }
                        catch { }
                        try {
                            fs.unlinkSync(dest);
                        }
                        catch { }
                        reject(new Error('Cancelled'));
                        return;
                    }
                    done += chunk.length;
                    if (total > 0) {
                        progress.report({ message: `${Math.round((done / total) * 100)}%` });
                    }
                    else {
                        progress.report({ message: `${Math.round(done / 1024 / 1024)}MB` });
                    }
                });
                res.pipe(file);
                file.on('finish', () => file.close(() => resolve()));
                file.on('error', reject);
            })
                .on('error', reject);
        };
        return new Promise((resolve, reject) => doGet(url, resolve, reject));
    }
}
exports.OllamaRuntimeManager = OllamaRuntimeManager;
//# sourceMappingURL=OllamaRuntimeManager.js.map
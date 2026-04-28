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
exports.EditHistory = void 0;
const vscode = __importStar(require("vscode"));
class EditHistory {
    constructor(context) {
        this.context = context;
        this.history = [];
        this.snapshotContent = new Map(); // uri.toString() -> content
        this.history = context.workspaceState.get('freeAgent_editHistory', []);
        const provider = {
            provideTextDocumentContent: (uri) => {
                return this.snapshotContent.get(uri.toString()) ?? '';
            },
        };
        context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('freeagent', provider));
    }
    async push(files, before, after) {
        const id = String(Date.now());
        const snap = {
            id,
            timestamp: Date.now(),
            files,
            beforeContent: before,
            afterContent: after,
        };
        this.history.push(snap);
        if (this.history.length > 50)
            this.history.shift();
        await this.context.workspaceState.update('freeAgent_editHistory', this.history);
        // Cache virtual docs content for diff view
        for (const f of files) {
            const bUri = this.makeSnapshotUri('before', id, f);
            const aUri = this.makeSnapshotUri('after', id, f);
            this.snapshotContent.set(bUri.toString(), before[f] ?? '');
            this.snapshotContent.set(aUri.toString(), after[f] ?? '');
        }
        return snap;
    }
    getHistory() {
        return this.history;
    }
    makeSnapshotUri(kind, id, fsPath) {
        // Use relative path only for readability
        const rel = vscode.workspace.asRelativePath(fsPath);
        return vscode.Uri.parse(`freeagent:/${kind}/${id}/${encodeURIComponent(rel)}`);
    }
    async showDiffForSnapshot(snap) {
        // Show diff for first file (or you can loop all if you want)
        const first = snap.files[0];
        if (!first)
            return;
        const beforeUri = this.makeSnapshotUri('before', snap.id, first);
        const afterUri = this.makeSnapshotUri('after', snap.id, first);
        const title = `FreeAgent Diff: ${vscode.workspace.asRelativePath(first)}`;
        await vscode.commands.executeCommand('vscode.diff', beforeUri, afterUri, title);
    }
    async revertLast() {
        if (this.history.length === 0)
            return false;
        const lastIndex = this.history.length - 1;
        return this.revertAt(lastIndex);
    }
    // WARNING: reverting a non-last snapshot can overwrite newer changes.
    async revertAt(index) {
        if (index < 0 || index >= this.history.length)
            return false;
        const snap = this.history[index];
        // Remove the snapshot from history (so reverts are consistent)
        this.history.splice(index, 1);
        await this.context.workspaceState.update('freeAgent_editHistory', this.history);
        for (const file of snap.files) {
            const before = snap.beforeContent[file];
            const uri = vscode.Uri.file(file);
            try {
                if (before === null) {
                    // File didn't exist before => delete it if exists now
                    try {
                        await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true });
                    }
                    catch {
                        // ignore if already missing
                    }
                }
                else {
                    await vscode.workspace.fs.writeFile(uri, Buffer.from(before, 'utf8'));
                }
            }
            catch (e) {
                vscode.window.showErrorMessage(`Failed to revert ${file}: ${e?.message ?? String(e)}`);
            }
        }
        return true;
    }
}
exports.EditHistory = EditHistory;
//# sourceMappingURL=EditHistory.js.map
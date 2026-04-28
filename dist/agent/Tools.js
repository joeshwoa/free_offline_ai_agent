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
exports.ToolManager = void 0;
const vscode = __importStar(require("vscode"));
const cp = __importStar(require("child_process"));
const path = __importStar(require("path"));
const diff_1 = require("diff");
class ToolManager {
    constructor(editHistory, memoryStore, pendingEdits) {
        this.editHistory = editHistory;
        this.memoryStore = memoryStore;
        this.pendingEdits = pendingEdits;
        this.outChannel = vscode.window.createOutputChannel('FreeAgent');
    }
    applyMode() {
        return vscode.workspace.getConfiguration('freeAgent').get('editApplyMode') ?? 'review';
    }
    interactionMode() {
        return vscode.workspace.getConfiguration('freeAgent').get('interactionMode') ?? 'code';
    }
    inReviewMode() {
        return this.applyMode() === 'review';
    }
    isReadOnly() {
        return this.interactionMode() === 'ask';
    }
    ensureWriteAccess() {
        if (this.isReadOnly()) {
            throw new Error("Read-only mode");
        }
    }
    getWorkspaceRoot() {
        const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (!root)
            throw new Error('No workspace open');
        return root;
    }
    resolveInsideWorkspace(relPath) {
        const root = this.getWorkspaceRoot();
        const resolved = path.resolve(root, relPath);
        const rootNorm = path.resolve(root) + path.sep;
        if (!resolved.startsWith(rootNorm))
            throw new Error('Blocked: path is outside workspace.');
        return vscode.Uri.file(resolved);
    }
    rel(fsPath) {
        return vscode.workspace.asRelativePath(fsPath);
    }
    // ---------- Used by commands to reject ----------
    async revertPendingEdit(edit) {
        for (const fsPath of Object.keys(edit.beforeByFsPath)) {
            const before = edit.beforeByFsPath[fsPath];
            const uri = vscode.Uri.file(fsPath);
            if (before === null) {
                // file didn't exist -> delete it now
                try {
                    await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true });
                }
                catch { }
            }
            else {
                await vscode.workspace.fs.writeFile(uri, Buffer.from(before, 'utf8'));
            }
        }
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
    }
    // ---------- Tools entrypoint ----------
    async executeTool(name, args) {
        try {
            switch (name) {
                case 'list_files': return await this.listFiles(args);
                case 'search': return await this.search(args);
                case 'read_file': return await this.readFile(args);
                // Write tools
                case 'write_file': {
                    this.ensureWriteAccess();
                    return await this.writeFile(args);
                }
                case 'create_file': {
                    this.ensureWriteAccess();
                    return await this.createFile(args);
                }
                case 'replace_range': {
                    this.ensureWriteAccess();
                    return await this.replaceRange(args);
                }
                case 'apply_patch': {
                    this.ensureWriteAccess();
                    return await this.applyPatchTool(args);
                }
                case 'delete_file': {
                    this.ensureWriteAccess();
                    return await this.deleteFile(args);
                }
                case 'rename_file': {
                    this.ensureWriteAccess();
                    return await this.renameFile(args);
                }
                case 'run_command': {
                    // Block command execution in Ask mode as it can be destructive
                    this.ensureWriteAccess();
                    return await this.runCommand(args);
                }
                default: return { ok: false, error: `Unknown tool: ${name}` };
            }
        }
        catch (e) {
            return { ok: false, error: e.message };
        }
    }
    // ---------- Tools ----------
    async listFiles(args) {
        const root = this.getWorkspaceRoot();
        const dirUri = args?.path ? this.resolveInsideWorkspace(args.path) : vscode.Uri.file(root);
        const entries = await vscode.workspace.fs.readDirectory(dirUri);
        const excludes = new Set(['.git', 'node_modules', '.DS_Store']);
        const filtered = entries.filter(([name]) => !excludes.has(name));
        return {
            ok: true,
            entries: filtered.map(([name, type]) => ({
                name,
                type: type === vscode.FileType.Directory ? 'dir' : 'file',
            })),
        };
    }
    // Content search (naive)
    async search(args) {
        const results = [];
        // Limit search to reasonable set
        const files = await vscode.workspace.findFiles('**/*', '**/node_modules/**', 200);
        for (const file of files) {
            if (results.length >= 50)
                break;
            try {
                const doc = await vscode.workspace.openTextDocument(file);
                const text = doc.getText();
                // Case insensitive simple index check
                const index = text.toLowerCase().indexOf(args.query.toLowerCase());
                if (index !== -1) {
                    const pos = doc.positionAt(index);
                    const line = pos.line + 1;
                    const snippet = doc.lineAt(pos.line).text.trim();
                    results.push({
                        path: vscode.workspace.asRelativePath(file),
                        line,
                        preview: snippet.length > 100 ? snippet.slice(0, 100) + '...' : snippet
                    });
                }
            }
            catch { }
        }
        return { ok: true, results };
    }
    async readFile(args) {
        const uri = this.resolveInsideWorkspace(args.path);
        const doc = await vscode.workspace.openTextDocument(uri);
        return { ok: true, content: doc.getText() };
    }
    // Helper: apply a file write and return before/after snapshot
    async applyWrite(relPath, content) {
        const uri = this.resolveInsideWorkspace(relPath);
        let before = null;
        try {
            before = (await vscode.workspace.fs.readFile(uri)).toString();
        }
        catch {
            before = null;
        }
        await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
        const after = content;
        const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
        await this.editHistory.showDiffForSnapshot(snap);
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
        try {
            await vscode.commands.executeCommand('revealInExplorer', uri);
        }
        catch { }
        return { uri, before, after };
    }
    stageReview(type, title, beforeByFsPath, afterByFsPath, meta) {
        const files = Object.keys({ ...beforeByFsPath, ...afterByFsPath }).map(p => this.rel(p));
        // Compute aggregate added/removed using line diff for the first changed file as an approximation.
        let added = 0;
        let removed = 0;
        for (const fsPath of Object.keys(afterByFsPath)) {
            const before = (beforeByFsPath[fsPath] ?? '');
            const after = (afterByFsPath[fsPath] ?? '');
            try {
                const parts = (0, diff_1.diffLines)(before || '', after || '');
                for (const p of parts) {
                    if (p.added)
                        added += (p.count ?? p.value.split('\n').length - 1);
                    if (p.removed)
                        removed += (p.count ?? p.value.split('\n').length - 1);
                }
            }
            catch { }
        }
        const e = this.pendingEdits.add({
            type,
            title,
            files,
            beforeByFsPath,
            afterByFsPath,
            meta,
            diffStat: { added, removed },
        });
        return { ok: true, staged: true, editId: e.id, title: e.title };
    }
    async writeFile(args) {
        // Always apply; in review mode also add a pending edit for accept/reject
        const { uri, before, after } = await this.applyWrite(args.path, args.content);
        if (this.inReviewMode()) {
            return this.stageReview('write', `Write ${args.path}`, { [uri.fsPath]: before }, { [uri.fsPath]: after });
        }
        return { ok: true };
    }
    async createFile(args) {
        const content = args.content || '';
        const { uri, before, after } = await this.applyWrite(args.path, content);
        if (this.inReviewMode()) {
            return this.stageReview('create', `Create ${args.path}`, { [uri.fsPath]: before }, // null means didn't exist
            { [uri.fsPath]: after });
        }
        return { ok: true };
    }
    async applyPatchTool(args) {
        const uri = this.resolveInsideWorkspace(args.path);
        const before = (await vscode.workspace.fs.readFile(uri)).toString();
        const after = (0, diff_1.applyPatch)(before, args.patch);
        if (after === false)
            return { ok: false, error: 'Failed to apply patch cleanly.' };
        await vscode.workspace.fs.writeFile(uri, Buffer.from(after, 'utf8'));
        const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
        await this.editHistory.showDiffForSnapshot(snap);
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
        try {
            await vscode.commands.executeCommand('revealInExplorer', uri);
        }
        catch { }
        if (this.inReviewMode()) {
            return this.stageReview('apply_patch', `Patch ${args.path}`, { [uri.fsPath]: before }, { [uri.fsPath]: after });
        }
        return { ok: true };
    }
    async replaceRange(args) {
        const uri = this.resolveInsideWorkspace(args.path);
        const before = (await vscode.workspace.fs.readFile(uri)).toString();
        const edit = new vscode.WorkspaceEdit();
        const range = new vscode.Range(new vscode.Position(args.startLine - 1, 0), new vscode.Position(args.endLine, 0));
        edit.replace(uri, range, args.newText + (args.newText.endsWith('\n') ? '' : '\n'));
        const applied = await vscode.workspace.applyEdit(edit);
        if (!applied)
            throw new Error('Failed to apply edit');
        const after = (await vscode.workspace.fs.readFile(uri)).toString();
        const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
        await this.editHistory.showDiffForSnapshot(snap);
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
        try {
            await vscode.commands.executeCommand('revealInExplorer', uri);
        }
        catch { }
        if (this.inReviewMode()) {
            return this.stageReview('replace', `Edit ${args.path} (${args.startLine}-${args.endLine})`, { [uri.fsPath]: before }, { [uri.fsPath]: after });
        }
        return { ok: true };
    }
    async deleteFile(args) {
        const confirm = vscode.workspace.getConfiguration('freeAgent').get('confirmDeletes', true);
        if (confirm) {
            const ans = await vscode.window.showWarningMessage(`Delete ${args.path}?`, 'Yes', 'No');
            if (ans !== 'Yes')
                throw new Error('User denied delete');
        }
        const uri = this.resolveInsideWorkspace(args.path);
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.type === vscode.FileType.Directory) {
            throw new Error('Refusing to delete a directory (not safely revertible yet).');
        }
        const before = (await vscode.workspace.fs.readFile(uri)).toString();
        await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true });
        const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: null });
        await this.editHistory.showDiffForSnapshot(snap);
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
        if (this.inReviewMode()) {
            return this.stageReview('delete', `Delete ${args.path}`, { [uri.fsPath]: before }, { [uri.fsPath]: null });
        }
        return { ok: true };
    }
    async renameFile(args) {
        const oldUri = this.resolveInsideWorkspace(args.oldPath);
        const newUri = this.resolveInsideWorkspace(args.newPath);
        const before = (await vscode.workspace.fs.readFile(oldUri)).toString();
        await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });
        const snap = await this.editHistory.push([oldUri.fsPath, newUri.fsPath], { [oldUri.fsPath]: before, [newUri.fsPath]: null }, { [oldUri.fsPath]: null, [newUri.fsPath]: before });
        await this.editHistory.showDiffForSnapshot(snap);
        try {
            await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer');
        }
        catch { }
        try {
            await vscode.commands.executeCommand('revealInExplorer', newUri);
        }
        catch { }
        if (this.inReviewMode()) {
            // Reject will restore by writing old content back to old path and deleting new path.
            return this.stageReview('rename', `Rename ${args.oldPath} → ${args.newPath}`, { [oldUri.fsPath]: before, [newUri.fsPath]: null }, { [oldUri.fsPath]: null, [newUri.fsPath]: before }, { oldPath: args.oldPath, newPath: args.newPath });
        }
        return { ok: true };
    }
    async runCommand(args) {
        const config = vscode.workspace.getConfiguration('freeAgent');
        const auto = config.get('autoRunCommands', false);
        const root = this.getWorkspaceRoot();
        const cwd = args.cwd ? this.resolveInsideWorkspace(args.cwd).fsPath : root;
        if (!auto) {
            const ans = await vscode.window.showInformationMessage(`Execute: ${args.command}\nCWD: ${cwd}`, { modal: true }, 'Run', 'Cancel');
            if (ans !== 'Run')
                throw new Error('User denied command execution');
        }
        return await new Promise((resolve) => {
            this.outChannel.show(true);
            this.outChannel.appendLine(`> ${args.command} (cwd: ${cwd})`);
            cp.exec(args.command, { cwd, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
                resolve({
                    ok: !err,
                    exitCode: err ? (err.code ?? 1) : 0,
                    stdout: (stdout ?? '').toString().slice(0, 8000),
                    stderr: (stderr ?? '').toString().slice(0, 8000),
                });
            });
        });
    }
}
exports.ToolManager = ToolManager;
//# sourceMappingURL=Tools.js.map
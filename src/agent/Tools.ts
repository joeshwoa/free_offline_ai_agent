import * as vscode from 'vscode';
import * as cp from 'child_process';
import * as path from 'path';
import { applyPatch, diffLines } from 'diff';
import { EditHistory } from './EditHistory';
import { MemoryStore } from './MemoryStore';
import { PendingEditsStore, PendingEdit, PendingEditType } from './PendingEditsStore';

export class ToolManager {
  private outChannel: vscode.OutputChannel;

  constructor(
    private editHistory: EditHistory,
    private memoryStore: MemoryStore,
    private pendingEdits: PendingEditsStore
  ) {
    this.outChannel = vscode.window.createOutputChannel('FreeAgent');
  }

  private applyMode(): 'review' | 'auto' {
    return (vscode.workspace.getConfiguration('freeAgent').get('editApplyMode') as any) ?? 'review';
  }

  private interactionMode(): 'code' | 'ask' {
    return (vscode.workspace.getConfiguration('freeAgent').get('interactionMode') as any) ?? 'code';
  }

  private inReviewMode(): boolean {
    return this.applyMode() === 'review';
  }

  private isReadOnly(): boolean {
    return this.interactionMode() === 'ask';
  }

  private ensureWriteAccess() {
    if (this.isReadOnly()) {
      throw new Error("Read-only mode");
    }
  }

  private getWorkspaceRoot(): string {
    const root = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (!root) throw new Error('No workspace open');
    return root;
  }

  private resolveInsideWorkspace(relPath: string): vscode.Uri {
    const root = this.getWorkspaceRoot();
    const resolved = path.resolve(root, relPath);
    const rootNorm = path.resolve(root) + path.sep;
    if (!resolved.startsWith(rootNorm)) throw new Error('Blocked: path is outside workspace.');
    return vscode.Uri.file(resolved);
  }

  private rel(fsPath: string): string {
    return vscode.workspace.asRelativePath(fsPath);
  }

  // ---------- Used by commands to reject ----------
  public async revertPendingEdit(edit: PendingEdit): Promise<void> {
    for (const fsPath of Object.keys(edit.beforeByFsPath)) {
      const before = edit.beforeByFsPath[fsPath];
      const uri = vscode.Uri.file(fsPath);

      if (before === null) {
        // file didn't exist -> delete it now
        try { await vscode.workspace.fs.delete(uri, { recursive: false, useTrash: true }); } catch { }
      } else {
        await vscode.workspace.fs.writeFile(uri, Buffer.from(before, 'utf8'));
      }
    }

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }
  }

  // ---------- Tools entrypoint ----------
  public async executeTool(name: string, args: any): Promise<any> {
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
    } catch (e: any) {
      return { ok: false, error: e.message };
    }
  }

  // ---------- Tools ----------
  private async listFiles(args: { path?: string }) {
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
  private async search(args: { query: string }) {
    const results: Array<{ path: string; line: number; preview: string }> = [];

    // Limit search to reasonable set
    const files = await vscode.workspace.findFiles('**/*', '**/node_modules/**', 200);

    for (const file of files) {
      if (results.length >= 50) break;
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
      } catch { }
    }

    return { ok: true, results };
  }

  private async readFile(args: { path: string }) {
    const uri = this.resolveInsideWorkspace(args.path);
    const doc = await vscode.workspace.openTextDocument(uri);
    return { ok: true, content: doc.getText() };
  }

  // Helper: apply a file write and return before/after snapshot
  private async applyWrite(relPath: string, content: string) {
    const uri = this.resolveInsideWorkspace(relPath);

    let before: string | null = null;
    try { before = (await vscode.workspace.fs.readFile(uri)).toString(); } catch { before = null; }

    await vscode.workspace.fs.writeFile(uri, Buffer.from(content, 'utf8'));
    const after: string | null = content;

    const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
    await this.editHistory.showDiffForSnapshot(snap);

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }
    try { await vscode.commands.executeCommand('revealInExplorer', uri); } catch { }

    return { uri, before, after };
  }

  private stageReview(type: PendingEditType, title: string, beforeByFsPath: Record<string, string | null>, afterByFsPath: Record<string, string | null>, meta?: any) {
    const files = Object.keys({ ...beforeByFsPath, ...afterByFsPath }).map(p => this.rel(p));

    // Compute aggregate added/removed using line diff for the first changed file as an approximation.
    let added = 0; let removed = 0;
    for (const fsPath of Object.keys(afterByFsPath)) {
      const before = (beforeByFsPath[fsPath] ?? '') as string;
      const after = (afterByFsPath[fsPath] ?? '') as string;
      try {
        const parts = diffLines(before || '', after || '');
        for (const p of parts) {
          if (p.added) added += (p.count ?? p.value.split('\n').length - 1);
          if (p.removed) removed += (p.count ?? p.value.split('\n').length - 1);
        }
      } catch { }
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

  private async writeFile(args: { path: string; content: string }) {
    // Always apply; in review mode also add a pending edit for accept/reject
    const { uri, before, after } = await this.applyWrite(args.path, args.content);

    if (this.inReviewMode()) {
      return this.stageReview(
        'write',
        `Write ${args.path}`,
        { [uri.fsPath]: before },
        { [uri.fsPath]: after }
      );
    }
    return { ok: true };
  }

  private async createFile(args: { path: string; content?: string }) {
    const content = args.content || '';
    const { uri, before, after } = await this.applyWrite(args.path, content);

    if (this.inReviewMode()) {
      return this.stageReview(
        'create',
        `Create ${args.path}`,
        { [uri.fsPath]: before }, // null means didn't exist
        { [uri.fsPath]: after }
      );
    }
    return { ok: true };
  }

  private async applyPatchTool(args: { path: string; patch: string }) {
    const uri = this.resolveInsideWorkspace(args.path);
    const before = (await vscode.workspace.fs.readFile(uri)).toString();
    const after = applyPatch(before, args.patch);

    if (after === false) return { ok: false, error: 'Failed to apply patch cleanly.' };

    await vscode.workspace.fs.writeFile(uri, Buffer.from(after, 'utf8'));

    const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
    await this.editHistory.showDiffForSnapshot(snap);

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }
    try { await vscode.commands.executeCommand('revealInExplorer', uri); } catch { }

    if (this.inReviewMode()) {
      return this.stageReview(
        'apply_patch',
        `Patch ${args.path}`,
        { [uri.fsPath]: before },
        { [uri.fsPath]: after }
      );
    }
    return { ok: true };
  }

  private async replaceRange(args: { path: string; startLine: number; endLine: number; newText: string }) {
    const uri = this.resolveInsideWorkspace(args.path);
    const before = (await vscode.workspace.fs.readFile(uri)).toString();

    const edit = new vscode.WorkspaceEdit();
    const range = new vscode.Range(
      new vscode.Position(args.startLine - 1, 0),
      new vscode.Position(args.endLine, 0)
    );
    edit.replace(uri, range, args.newText + (args.newText.endsWith('\n') ? '' : '\n'));

    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) throw new Error('Failed to apply edit');

    const after = (await vscode.workspace.fs.readFile(uri)).toString();

    const snap = await this.editHistory.push([uri.fsPath], { [uri.fsPath]: before }, { [uri.fsPath]: after });
    await this.editHistory.showDiffForSnapshot(snap);

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }
    try { await vscode.commands.executeCommand('revealInExplorer', uri); } catch { }

    if (this.inReviewMode()) {
      return this.stageReview(
        'replace',
        `Edit ${args.path} (${args.startLine}-${args.endLine})`,
        { [uri.fsPath]: before },
        { [uri.fsPath]: after }
      );
    }
    return { ok: true };
  }

  private async deleteFile(args: { path: string }) {
    const confirm = vscode.workspace.getConfiguration('freeAgent').get('confirmDeletes', true);
    if (confirm) {
      const ans = await vscode.window.showWarningMessage(`Delete ${args.path}?`, 'Yes', 'No');
      if (ans !== 'Yes') throw new Error('User denied delete');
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

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }

    if (this.inReviewMode()) {
      return this.stageReview(
        'delete',
        `Delete ${args.path}`,
        { [uri.fsPath]: before },
        { [uri.fsPath]: null }
      );
    }
    return { ok: true };
  }

  private async renameFile(args: { oldPath: string; newPath: string }) {
    const oldUri = this.resolveInsideWorkspace(args.oldPath);
    const newUri = this.resolveInsideWorkspace(args.newPath);

    const before = (await vscode.workspace.fs.readFile(oldUri)).toString();
    await vscode.workspace.fs.rename(oldUri, newUri, { overwrite: false });

    const snap = await this.editHistory.push(
      [oldUri.fsPath, newUri.fsPath],
      { [oldUri.fsPath]: before, [newUri.fsPath]: null },
      { [oldUri.fsPath]: null, [newUri.fsPath]: before }
    );
    await this.editHistory.showDiffForSnapshot(snap);

    try { await vscode.commands.executeCommand('workbench.files.action.refreshFilesExplorer'); } catch { }
    try { await vscode.commands.executeCommand('revealInExplorer', newUri); } catch { }

    if (this.inReviewMode()) {
      // Reject will restore by writing old content back to old path and deleting new path.
      return this.stageReview(
        'rename',
        `Rename ${args.oldPath} → ${args.newPath}`,
        { [oldUri.fsPath]: before, [newUri.fsPath]: null },
        { [oldUri.fsPath]: null, [newUri.fsPath]: before },
        { oldPath: args.oldPath, newPath: args.newPath }
      );
    }
    return { ok: true };
  }

  private async runCommand(args: { command: string; cwd?: string }) {
    const config = vscode.workspace.getConfiguration('freeAgent');
    const auto = config.get('autoRunCommands', false);

    const root = this.getWorkspaceRoot();
    const cwd = args.cwd ? this.resolveInsideWorkspace(args.cwd).fsPath : root;

    if (!auto) {
      const ans = await vscode.window.showInformationMessage(
        `Execute: ${args.command}\nCWD: ${cwd}`,
        { modal: true },
        'Run',
        'Cancel'
      );
      if (ans !== 'Run') throw new Error('User denied command execution');
    }

    return await new Promise((resolve) => {
      this.outChannel.show(true);
      this.outChannel.appendLine(`> ${args.command} (cwd: ${cwd})`);

      cp.exec(args.command, { cwd, maxBuffer: 1024 * 1024 }, (err: any, stdout: string, stderr: string) => {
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

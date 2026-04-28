import * as vscode from 'vscode';

export interface EditSnapshot {
  id: string; // timestamp-based
  timestamp: number;
  files: string[];
  // null => file did NOT exist before
  beforeContent: { [fsPath: string]: string | null };
  // null => file is deleted after
  afterContent: { [fsPath: string]: string | null };
}

export class EditHistory {
  private history: EditSnapshot[] = [];
  private snapshotContent = new Map<string, string>(); // uri.toString() -> content

  constructor(private context: vscode.ExtensionContext) {
    this.history = context.workspaceState.get<EditSnapshot[]>('freeAgent_editHistory', []);

    const provider: vscode.TextDocumentContentProvider = {
      provideTextDocumentContent: (uri) => {
        return this.snapshotContent.get(uri.toString()) ?? '';
      },
    };

    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider('freeagent', provider)
    );
  }

  public async push(files: string[], before: { [p: string]: string | null }, after: { [p: string]: string | null }) {
    const id = String(Date.now());
    const snap: EditSnapshot = {
      id,
      timestamp: Date.now(),
      files,
      beforeContent: before,
      afterContent: after,
    };

    this.history.push(snap);
    if (this.history.length > 50) this.history.shift();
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

  public getHistory(): EditSnapshot[] {
    return this.history;
  }

  public makeSnapshotUri(kind: 'before' | 'after', id: string, fsPath: string): vscode.Uri {
    // Use relative path only for readability
    const rel = vscode.workspace.asRelativePath(fsPath);
    return vscode.Uri.parse(`freeagent:/${kind}/${id}/${encodeURIComponent(rel)}`);
  }

  public async showDiffForSnapshot(snap: EditSnapshot): Promise<void> {
    // Show diff for first file (or you can loop all if you want)
    const first = snap.files[0];
    if (!first) return;

    const beforeUri = this.makeSnapshotUri('before', snap.id, first);
    const afterUri = this.makeSnapshotUri('after', snap.id, first);

    const title = `FreeAgent Diff: ${vscode.workspace.asRelativePath(first)}`;
    await vscode.commands.executeCommand('vscode.diff', beforeUri, afterUri, title);
  }

  public async revertLast(): Promise<boolean> {
    if (this.history.length === 0) return false;
    const lastIndex = this.history.length - 1;
    return this.revertAt(lastIndex);
  }

  // WARNING: reverting a non-last snapshot can overwrite newer changes.
  public async revertAt(index: number): Promise<boolean> {
    if (index < 0 || index >= this.history.length) return false;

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
          } catch {
            // ignore if already missing
          }
        } else {
          await vscode.workspace.fs.writeFile(uri, Buffer.from(before, 'utf8'));
        }
      } catch (e: any) {
        vscode.window.showErrorMessage(`Failed to revert ${file}: ${e?.message ?? String(e)}`);
      }
    }

    return true;
  }
}

import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

export type PendingEditType = 'create' | 'write' | 'replace' | 'apply_patch' | 'delete' | 'rename';

export type PendingEdit = {
  id: string;
  ts: number;
  type: PendingEditType;
  title: string;
  // workspace-relative paths (for UI)
  files: string[];

  // For revert/accept logic (absolute fsPath keys)
  beforeByFsPath: Record<string, string | null>; // null => did not exist
  afterByFsPath: Record<string, string | null>;  // null => deleted

  // extra info for rename
  meta?: any;

  diffStat?: { added: number; removed: number };
};

type DB = { version: 1; edits: PendingEdit[] };

export class PendingEditsStore {
  private db: DB = { version: 1, edits: [] };
  private readonly emitter = new vscode.EventEmitter<void>();
  public readonly onDidChange = this.emitter.event;
  private dbPath?: string;

  constructor(private readonly context: vscode.ExtensionContext) {
    const dir = context.storageUri?.fsPath;
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      this.dbPath = path.join(dir, 'freeagent-pending-edits.json');
      this.load();
    }

    const provider: vscode.TextDocumentContentProvider = {
      provideTextDocumentContent: (uri) => {
        const parts = uri.path.split('/').filter(Boolean);
        const kind = parts[0];
        const editId = parts[1];
        const qsPath = new URLSearchParams(uri.query || '').get('p');
        const fsPath = qsPath ? decodeURIComponent(qsPath) : decodeURIComponent(parts.slice(2).join('/'));

        if (!kind || !editId || !fsPath) return '';
        const edit = this.get(editId);
        if (!edit) return '';

        const map = kind === 'before' ? edit.beforeByFsPath : edit.afterByFsPath;
        const content = map?.[fsPath];
        if (content === null || typeof content === 'undefined') return '';
        return content;
      },
    };

    context.subscriptions.push(
      vscode.workspace.registerTextDocumentContentProvider('freeagent-pending', provider)
    );
  }

  private load() {
    try {
      if (!this.dbPath) return;
      if (!fs.existsSync(this.dbPath)) return;
      const raw = fs.readFileSync(this.dbPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1 && Array.isArray(parsed.edits)) this.db = parsed;
    } catch {
      this.db = { version: 1, edits: [] };
    }
  }

  private save() {
    try {
      if (!this.dbPath) return;
      fs.writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
    } catch {}
  }

  public list(): PendingEdit[] {
    return [...this.db.edits].sort((a, b) => b.ts - a.ts);
  }

  public get(id: string): PendingEdit | undefined {
    return this.db.edits.find(e => e.id === id);
  }

  public add(edit: Omit<PendingEdit, 'id' | 'ts'>): PendingEdit {
    const e: PendingEdit = {
      id: crypto.randomBytes(10).toString('hex'),
      ts: Date.now(),
      ...edit,
    };
    this.db.edits.push(e);
    if (this.db.edits.length > 100) this.db.edits.shift();
    this.save();
    this.emitter.fire();
    return e;
  }

  public remove(id: string) {
    this.db.edits = this.db.edits.filter(e => e.id !== id);
    this.save();
    this.emitter.fire();
  }

  public clear() {
    this.db.edits = [];
    this.save();
    this.emitter.fire();
  }
}

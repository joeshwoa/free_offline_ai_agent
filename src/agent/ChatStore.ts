import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  ts: number;
  images?: string[]; // base64 images for vision-capable models
}

export interface ChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  workspacePath: string;
  updatedAt: number;
}

export class ChatStore {
  private storageUri: vscode.Uri;
  private threads: Map<string, ChatThread> = new Map();

  constructor(context: vscode.ExtensionContext) {
    this.storageUri = context.globalStorageUri;
    // Ensure storage exists
    if (!fs.existsSync(this.storageUri.fsPath)) {
      fs.mkdirSync(this.storageUri.fsPath, { recursive: true });
    }
    this.load();
  }

  private getFilePath(): string {
    return path.join(this.storageUri.fsPath, 'chats.json');
  }

  private load() {
    const fp = this.getFilePath();
    if (fs.existsSync(fp)) {
      try {
        const data = JSON.parse(fs.readFileSync(fp, 'utf8'));
        if (Array.isArray(data)) {
          data.forEach((t: ChatThread) => this.threads.set(t.id, t));
        }
      } catch (e) {
        console.error("Failed to load chats", e);
      }
    }
  }

  private save() {
    const fp = this.getFilePath();
    const data = Array.from(this.threads.values());
    fs.writeFileSync(fp, JSON.stringify(data, null, 2));
  }

  public getWorkspacePath(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
  }

  public createThread(workspacePath: string, title: string = "New Chat"): ChatThread {
    const id = Date.now().toString() + Math.random().toString(36).substring(2, 6);
    const thread: ChatThread = {
      id,
      title,
      messages: [],
      workspacePath,
      updatedAt: Date.now()
    };
    this.threads.set(id, thread);
    this.save();
    return thread;
  }

  public getThread(id: string): ChatThread | undefined {
    return this.threads.get(id);
  }

  public listThreadsForWorkspace(workspacePath: string): ChatThread[] {
    return Array.from(this.threads.values())
      .filter(t => t.workspacePath === workspacePath)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public appendMessage(threadId: string, msg: ChatMessage) {
    const t = this.getThread(threadId);
    if (t) {
      t.messages.push(msg);
      t.updatedAt = Date.now();
      this.save();
    }
  }

  public renameThread(threadId: string, title: string) {
    const t = this.getThread(threadId);
    if (t) {
      t.title = title;
      this.save();
    }
  }

  public deleteThread(threadId: string) {
    this.threads.delete(threadId);
    this.save();
  }

  public clearThread(threadId: string) {
    const t = this.getThread(threadId);
    if (t) {
      t.messages = [];
      this.save();
    }
  }
}

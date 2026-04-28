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
exports.ChatStore = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const fs = __importStar(require("fs"));
class ChatStore {
    constructor(context) {
        this.threads = new Map();
        this.storageUri = context.globalStorageUri;
        // Ensure storage exists
        if (!fs.existsSync(this.storageUri.fsPath)) {
            fs.mkdirSync(this.storageUri.fsPath, { recursive: true });
        }
        this.load();
    }
    getFilePath() {
        return path.join(this.storageUri.fsPath, 'chats.json');
    }
    load() {
        const fp = this.getFilePath();
        if (fs.existsSync(fp)) {
            try {
                const data = JSON.parse(fs.readFileSync(fp, 'utf8'));
                if (Array.isArray(data)) {
                    data.forEach((t) => this.threads.set(t.id, t));
                }
            }
            catch (e) {
                console.error("Failed to load chats", e);
            }
        }
    }
    save() {
        const fp = this.getFilePath();
        const data = Array.from(this.threads.values());
        fs.writeFileSync(fp, JSON.stringify(data, null, 2));
    }
    getWorkspacePath() {
        return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
    }
    createThread(workspacePath, title = "New Chat") {
        const id = Date.now().toString() + Math.random().toString(36).substring(2, 6);
        const thread = {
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
    getThread(id) {
        return this.threads.get(id);
    }
    listThreadsForWorkspace(workspacePath) {
        return Array.from(this.threads.values())
            .filter(t => t.workspacePath === workspacePath)
            .sort((a, b) => b.updatedAt - a.updatedAt);
    }
    appendMessage(threadId, msg) {
        const t = this.getThread(threadId);
        if (t) {
            t.messages.push(msg);
            t.updatedAt = Date.now();
            this.save();
        }
    }
    renameThread(threadId, title) {
        const t = this.getThread(threadId);
        if (t) {
            t.title = title;
            this.save();
        }
    }
    deleteThread(threadId) {
        this.threads.delete(threadId);
        this.save();
    }
    clearThread(threadId) {
        const t = this.getThread(threadId);
        if (t) {
            t.messages = [];
            this.save();
        }
    }
}
exports.ChatStore = ChatStore;
//# sourceMappingURL=ChatStore.js.map
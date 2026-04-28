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
exports.PendingEditsStore = void 0;
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const crypto = __importStar(require("crypto"));
class PendingEditsStore {
    constructor(context) {
        this.context = context;
        this.db = { version: 1, edits: [] };
        this.emitter = new vscode.EventEmitter();
        this.onDidChange = this.emitter.event;
        const dir = context.storageUri?.fsPath;
        if (dir) {
            fs.mkdirSync(dir, { recursive: true });
            this.dbPath = path.join(dir, 'freeagent-pending-edits.json');
            this.load();
        }
        const provider = {
            provideTextDocumentContent: (uri) => {
                const parts = uri.path.split('/').filter(Boolean);
                const kind = parts[0];
                const editId = parts[1];
                const qsPath = new URLSearchParams(uri.query || '').get('p');
                const fsPath = qsPath ? decodeURIComponent(qsPath) : decodeURIComponent(parts.slice(2).join('/'));
                if (!kind || !editId || !fsPath)
                    return '';
                const edit = this.get(editId);
                if (!edit)
                    return '';
                const map = kind === 'before' ? edit.beforeByFsPath : edit.afterByFsPath;
                const content = map?.[fsPath];
                if (content === null || typeof content === 'undefined')
                    return '';
                return content;
            },
        };
        context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('freeagent-pending', provider));
    }
    load() {
        try {
            if (!this.dbPath)
                return;
            if (!fs.existsSync(this.dbPath))
                return;
            const raw = fs.readFileSync(this.dbPath, 'utf8');
            const parsed = JSON.parse(raw);
            if (parsed?.version === 1 && Array.isArray(parsed.edits))
                this.db = parsed;
        }
        catch {
            this.db = { version: 1, edits: [] };
        }
    }
    save() {
        try {
            if (!this.dbPath)
                return;
            fs.writeFileSync(this.dbPath, JSON.stringify(this.db, null, 2), 'utf8');
        }
        catch { }
    }
    list() {
        return [...this.db.edits].sort((a, b) => b.ts - a.ts);
    }
    get(id) {
        return this.db.edits.find(e => e.id === id);
    }
    add(edit) {
        const e = {
            id: crypto.randomBytes(10).toString('hex'),
            ts: Date.now(),
            ...edit,
        };
        this.db.edits.push(e);
        if (this.db.edits.length > 100)
            this.db.edits.shift();
        this.save();
        this.emitter.fire();
        return e;
    }
    remove(id) {
        this.db.edits = this.db.edits.filter(e => e.id !== id);
        this.save();
        this.emitter.fire();
    }
    clear() {
        this.db.edits = [];
        this.save();
        this.emitter.fire();
    }
}
exports.PendingEditsStore = PendingEditsStore;
//# sourceMappingURL=PendingEditsStore.js.map
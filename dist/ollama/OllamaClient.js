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
exports.OllamaClient = void 0;
const http = __importStar(require("http"));
const url_1 = require("url");
class OllamaClient {
    constructor(baseUrl = 'http://127.0.0.1:11434') {
        this.baseUrl = baseUrl;
    }
    async isRunning() {
        try {
            await this.get('/api/tags');
            return true;
        }
        catch {
            return false;
        }
    }
    async listModels() {
        const response = await this.get('/api/tags');
        return response.models || [];
    }
    async pullModel(model, onProgress) {
        return new Promise((resolve, reject) => {
            const u = new url_1.URL(this.baseUrl + '/api/pull');
            const req = http.request({
                hostname: u.hostname,
                port: u.port,
                path: u.pathname,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            }, (res) => {
                if (res.statusCode !== 200) {
                    reject(new Error(`Failed to pull model: ${res.statusCode}`));
                    return;
                }
                res.on('data', (chunk) => {
                    if (!onProgress)
                        return;
                    const lines = chunk.toString().split('\n');
                    for (const line of lines) {
                        if (!line.trim())
                            continue;
                        try {
                            onProgress(JSON.parse(line));
                        }
                        catch {
                            // ignore partial JSON lines
                        }
                    }
                });
                res.on('end', () => resolve());
            });
            req.on('error', reject);
            req.write(JSON.stringify({ name: model }));
            req.end();
        });
    }
    async deleteModel(model) {
        return new Promise((resolve, reject) => {
            const u = new url_1.URL(this.baseUrl + '/api/delete');
            const req = http.request({
                hostname: u.hostname,
                port: u.port,
                path: u.pathname,
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
            }, (res) => {
                if (res.statusCode === 200)
                    resolve();
                else
                    reject(new Error(`Failed to delete model: ${res.statusCode}`));
            });
            req.on('error', reject);
            req.write(JSON.stringify({ name: model }));
            req.end();
        });
    }
    get(path) {
        return new Promise((resolve, reject) => {
            const u = new url_1.URL(this.baseUrl + path);
            const req = http.get(u, (res) => {
                let data = '';
                res.on('data', (chunk) => (data += chunk));
                res.on('end', () => {
                    if (res.statusCode === 200) {
                        try {
                            resolve(JSON.parse(data));
                        }
                        catch (e) {
                            reject(e);
                        }
                    }
                    else {
                        reject(new Error(`Request failed with status ${res.statusCode}`));
                    }
                });
            });
            req.on('error', reject);
        });
    }
    async chat(model, messages, onChunk, opts) {
        return new Promise((resolve, reject) => {
            const u = new url_1.URL(this.baseUrl + '/api/chat');
            let fullResponse = '';
            let doneReason = 'stop';
            const req = http.request({
                hostname: u.hostname,
                port: u.port,
                path: u.pathname,
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                // Node supports AbortSignal on request options in modern versions,
                // but to be safe we also handle abort manually below.
                signal: opts?.signal,
            }, (res) => {
                if (res.statusCode !== 200) {
                    reject(new Error(`Failed to chat: ${res.statusCode}`));
                    return;
                }
                res.on('data', (chunk) => {
                    const lines = chunk.toString().split('\n');
                    for (const line of lines) {
                        if (!line.trim())
                            continue;
                        try {
                            const json = JSON.parse(line);
                            const content = json?.message?.content;
                            if (typeof content === 'string' && content.length) {
                                fullResponse += content;
                                onChunk(content);
                            }
                            if (json?.done) {
                                doneReason = json?.done_reason ?? doneReason;
                            }
                        }
                        catch {
                            // ignore partial JSON line
                        }
                    }
                });
                res.on('end', () => resolve({ content: fullResponse, doneReason }));
            });
            // Manual abort fallback
            if (opts?.signal) {
                const onAbort = () => {
                    try {
                        req.destroy(new Error('aborted'));
                    }
                    catch { }
                };
                if (opts.signal.aborted)
                    onAbort();
                else
                    opts.signal.addEventListener('abort', onAbort, { once: true });
            }
            req.on('error', (err) => {
                // normalize abort error
                if (err?.message === 'aborted')
                    reject(new Error('Request aborted'));
                else
                    reject(err);
            });
            req.write(JSON.stringify({
                model,
                messages,
                stream: true,
                options: { temperature: opts?.temperature ?? 0.2 },
            }));
            req.end();
        });
    }
}
exports.OllamaClient = OllamaClient;
//# sourceMappingURL=OllamaClient.js.map
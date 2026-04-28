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
exports.Agent = void 0;
const vscode = __importStar(require("vscode"));
const path = __importStar(require("path"));
const Tools_1 = require("./Tools");
class Agent {
    constructor(client, editHistory, memoryStore, pendingEdits) {
        this.client = client;
        this.toolManager = new Tools_1.ToolManager(editHistory, memoryStore, pendingEdits);
    }
    stop() {
        this.abortController?.abort();
    }
    async revertPendingEdit(edit) {
        return this.toolManager.revertPendingEdit(edit);
    }
    extractFirstJsonObject(text) {
        // Remove fenced code markers
        const s = String(text || '')
            .replace(/```json/gi, '```')
            .replace(/```/g, '')
            .trim();
        // Fast path: valid JSON already
        try {
            JSON.parse(s);
            return s;
        }
        catch { }
        // Try to find first balanced {...} object
        const start = s.indexOf('{');
        if (start < 0)
            return null;
        let depth = 0;
        let inStr = false;
        let esc = false;
        for (let i = start; i < s.length; i++) {
            const ch = s[i];
            if (inStr) {
                if (esc) {
                    esc = false;
                    continue;
                }
                if (ch === '\\') {
                    esc = true;
                    continue;
                }
                if (ch === '"')
                    inStr = false;
                continue;
            }
            else {
                if (ch === '"') {
                    inStr = true;
                    continue;
                }
                if (ch === '{')
                    depth++;
                if (ch === '}')
                    depth--;
                if (depth === 0) {
                    const candidate = s.slice(start, i + 1).trim();
                    try {
                        JSON.parse(candidate);
                        return candidate;
                    }
                    catch {
                        return null;
                    }
                }
            }
        }
        return null;
    }
    async run(history, model, onUpdate, onEvent) {
        const config = vscode.workspace.getConfiguration('freeAgent');
        const maxSteps = config.get('maxAgentSteps', 30);
        const temperature = config.get('temperature', 0.2);
        const systemPrompt = `You are FreeAgent, a coding agent inside VS Code.

CRITICAL RULES:
- Output ONLY a single valid JSON object (no markdown, no extra text).
- NEVER claim you created/edited/deleted/renamed files unless you actually used tools and received ok:true.
- If the user asks to create/edit/read/search files, you MUST use the tools.
- When unsure, read files first. When asked to create a file, call create_file.

Output formats:
1) Plan (optional):
{"type":"plan","steps":["..."]}
2) Tool call:
{"type":"tool","name":"...","args":{...}}
3) Final:
{"type":"final","message":"..."}

Final message requirements:
- Be direct and helpful.
- When you used tools, summarize what you did and where.
- If an action staged edits (staged:true), tell the user to review Accept/Reject, then Continue.
- Include a short "How to test" section when relevant.
 - Prefer Plan -> Execute -> Verify. If you created/edited files, verify before final.

Tools:
- list_files({path?: string})
- search({query: string})
- read_file({path: string})
- write_file({path: string, content: string})
- apply_patch({path: string, patch: string})
- replace_range({path: string, startLine: number, endLine: number, newText: string})
- create_file({path: string, content?: string})
- delete_file({path: string})
- rename_file({oldPath: string, newPath: string})
- run_command({command: string, cwd?: string})

Tool results come as:
TOOL_RESULT name=<tool> json=<json>

If a tool returns {"staged":true}, it means the change is pending review in the UI.
In that case, respond with a final message asking the user to Accept/Reject, then Continue.
`;
        // IMPORTANT: never mutate the caller history (prevents "Invalid JSON" spam in saved chats)
        const work = history.map(m => ({ role: m.role, content: m.content, images: m.images }));
        if (work.length === 0 || work[0].role !== 'system') {
            work.unshift({ role: 'system', content: systemPrompt });
        }
        let plan = null;
        let didWrite = false;
        let verifiedOnce = false;
        let verifyStageId = null;
        let verifyStageStart = 0;
        let executeStageId = null;
        let executeStageStart = 0;
        let consecutiveToolFailures = 0;
        let lastToolError = '';
        // -------- Stage: Plan (best-effort) --------
        {
            const planStageId = `stage-plan-${Date.now()}`;
            const planStageStart = Date.now();
            onEvent?.({ type: 'activityStart', id: planStageId, label: 'Plan', meta: { kind: 'stage', stage: 'plan' } });
            let planOut = '';
            this.abortController = new AbortController();
            try {
                await this.client.chat(model, (work.concat([
                    {
                        role: 'system',
                        content: 'Create a short execution plan as JSON. Output ONLY ONE JSON object with type="plan" and an array field steps (3-7 items). No markdown, no extra keys.'
                    }
                ])), (chunk) => { planOut += chunk; }, { temperature: Math.min(temperature, 0.2), signal: this.abortController.signal });
                const planJson = this.extractFirstJsonObject(planOut);
                if (planJson) {
                    const parsed = JSON.parse(planJson);
                    if (parsed?.type === 'plan' && Array.isArray(parsed?.steps)) {
                        plan = { type: 'plan', steps: parsed.steps.map((s) => String(s)) };
                        const planText = plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
                        work.push({ role: 'system', content: `Plan:\n${planText}` });
                    }
                }
            }
            catch (e) {
                const msg = String(e?.message ?? '');
                const aborted = msg.toLowerCase().includes('aborted') || msg.toLowerCase().includes('request aborted');
                onEvent?.({ type: 'activityEnd', id: planStageId, durationMs: Date.now() - planStageStart, ok: false });
                if (aborted)
                    return 'Stopped.';
                // planning is best-effort; proceed
            }
            finally {
                this.abortController = undefined;
            }
            onEvent?.({ type: 'activityEnd', id: planStageId, durationMs: Date.now() - planStageStart, ok: true });
        }
        // -------- Stage: Execute --------
        executeStageId = `stage-exec-${Date.now()}`;
        executeStageStart = Date.now();
        onEvent?.({ type: 'activityStart', id: executeStageId, label: 'Execute', meta: { kind: 'stage', stage: 'execute' } });
        let step = 0;
        while (step < maxSteps) {
            step++;
            const thoughtId = `thought-${Date.now()}-${step}`;
            const thoughtStart = Date.now();
            onEvent?.({ type: 'activityStart', id: thoughtId, label: 'Thought', meta: { kind: 'thought' } });
            let stepOutput = '';
            this.abortController = new AbortController();
            let doneReason = 'stop';
            try {
                const resp = await this.client.chat(model, work, (chunk) => {
                    stepOutput += chunk;
                    onUpdate(chunk);
                }, { temperature, signal: this.abortController.signal });
                doneReason = resp.doneReason;
            }
            catch (e) {
                const msg = String(e?.message ?? '');
                const aborted = msg.toLowerCase().includes('aborted') || msg.toLowerCase().includes('request aborted');
                onEvent?.({ type: 'activityEnd', id: thoughtId, durationMs: Date.now() - thoughtStart, ok: false });
                if (aborted)
                    return 'Stopped.';
                return `Error in agent loop: ${e?.message ?? String(e)}`;
            }
            finally {
                this.abortController = undefined;
            }
            onEvent?.({ type: 'activityEnd', id: thoughtId, durationMs: Date.now() - thoughtStart, ok: true });
            if (doneReason === 'length') {
                work.push({ role: 'assistant', content: stepOutput });
                work.push({ role: 'system', content: 'Continue. Output ONLY a single valid JSON object.' });
                continue;
            }
            const jsonText = this.extractFirstJsonObject(stepOutput);
            if (!jsonText) {
                work.push({ role: 'assistant', content: stepOutput });
                work.push({
                    role: 'system',
                    content: 'Your previous output was not valid JSON. Output ONLY ONE JSON object with type="tool" or type="final". No markdown.'
                });
                continue;
            }
            let action;
            try {
                action = JSON.parse(jsonText);
            }
            catch {
                work.push({ role: 'assistant', content: stepOutput });
                work.push({
                    role: 'system',
                    content: 'Your previous output JSON could not be parsed. Output ONLY ONE valid JSON object. No markdown.'
                });
                continue;
            }
            if (action?.type === 'plan' && Array.isArray(action?.steps)) {
                // In case the model emits a plan during execution, keep it as hidden context.
                plan = { type: 'plan', steps: action.steps.map((s) => String(s)) };
                const planText = plan.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
                work.push({ role: 'system', content: `Plan:\n${planText}` });
                work.push({ role: 'system', content: 'Proceed to execution. Use tools as needed, then verify before final.' });
                continue;
            }
            if (action?.type === 'final') {
                // Force a verification pass when we made changes.
                if (didWrite && !verifiedOnce) {
                    verifiedOnce = true;
                    verifyStageId = `stage-verify-${Date.now()}`;
                    verifyStageStart = Date.now();
                    onEvent?.({ type: 'activityStart', id: verifyStageId, label: 'Verify', meta: { kind: 'stage', stage: 'verify' } });
                    work.push({ role: 'assistant', content: jsonText });
                    work.push({
                        role: 'system',
                        content: 'Before final response, VERIFY your changes. Read back the files you touched and sanity-check imports/exports. If appropriate, run a non-destructive command like "npm test" or "npm run compile" (do not install deps). Then output a final JSON message.'
                    });
                    continue;
                }
                if (verifyStageId) {
                    onEvent?.({ type: 'activityEnd', id: verifyStageId, durationMs: Date.now() - verifyStageStart, ok: true });
                    verifyStageId = null;
                }
                if (executeStageId) {
                    onEvent?.({ type: 'activityEnd', id: executeStageId, durationMs: Date.now() - executeStageStart, ok: true });
                    executeStageId = null;
                }
                // Return final message only (UI will show this)
                return String(action.message ?? '');
            }
            if (action?.type === 'tool') {
                work.push({ role: 'assistant', content: jsonText });
                const toolName = String(action.name ?? '');
                if (toolName === 'write_file' ||
                    toolName === 'create_file' ||
                    toolName === 'apply_patch' ||
                    toolName === 'replace_range' ||
                    toolName === 'delete_file' ||
                    toolName === 'rename_file') {
                    didWrite = true;
                }
                const toolLabel = (() => {
                    try {
                        switch (String(action.name)) {
                            case 'read_file': {
                                const p = String(action.args?.path ?? '');
                                return `Read ${path.basename(p) || p}`;
                            }
                            case 'search': return `Search ${String(action.args?.query ?? '')}`;
                            case 'list_files': return `List files`;
                            case 'write_file': {
                                const p = String(action.args?.path ?? '');
                                return `Write ${path.basename(p) || p}`;
                            }
                            case 'create_file': {
                                const p = String(action.args?.path ?? '');
                                return `Create ${path.basename(p) || p}`;
                            }
                            case 'apply_patch': {
                                const p = String(action.args?.path ?? '');
                                return `Patch ${path.basename(p) || p}`;
                            }
                            case 'replace_range': {
                                const p = String(action.args?.path ?? '');
                                return `Edit ${path.basename(p) || p}`;
                            }
                            case 'delete_file': {
                                const p = String(action.args?.path ?? '');
                                return `Delete ${path.basename(p) || p}`;
                            }
                            case 'rename_file': {
                                const p = String(action.args?.oldPath ?? '');
                                return `Rename ${path.basename(p) || p}`;
                            }
                            case 'run_command': return `Run ${String(action.args?.command ?? '')}`;
                            default: return `Tool ${String(action.name ?? '')}`;
                        }
                    }
                    catch {
                        return `Tool ${String(action.name ?? '')}`;
                    }
                })();
                const toolMeta = (() => {
                    try {
                        const name = String(action.name || '');
                        if (name === 'read_file' || name === 'write_file' || name === 'create_file' || name === 'apply_patch' || name === 'replace_range' || name === 'delete_file') {
                            return { tool: name, path: String(action.args?.path ?? '') };
                        }
                        if (name === 'rename_file') {
                            return { tool: name, path: String(action.args?.newPath ?? action.args?.oldPath ?? '') };
                        }
                        return { tool: name };
                    }
                    catch {
                        return undefined;
                    }
                })();
                const toolId = `tool-${Date.now()}-${step}`;
                const toolStart = Date.now();
                onEvent?.({ type: 'activityStart', id: toolId, label: toolLabel, meta: toolMeta });
                const result = await this.toolManager.executeTool(action.name, action.args);
                onEvent?.({
                    type: 'activityEnd',
                    id: toolId,
                    durationMs: Date.now() - toolStart,
                    ok: result?.ok !== false,
                });
                work.push({
                    role: 'user',
                    content: `TOOL_RESULT name=${action.name} json=${JSON.stringify(result)}`
                });
                if (result?.ok === false) {
                    consecutiveToolFailures++;
                    lastToolError = String(result?.error ?? 'Tool failed');
                    work.push({ role: 'system', content: `Tool failed: ${lastToolError}. Diagnose and try a different approach.` });
                }
                else {
                    consecutiveToolFailures = 0;
                }
                if (consecutiveToolFailures >= 3) {
                    if (verifyStageId) {
                        onEvent?.({ type: 'activityEnd', id: verifyStageId, durationMs: Date.now() - verifyStageStart, ok: false });
                        verifyStageId = null;
                    }
                    if (executeStageId) {
                        onEvent?.({ type: 'activityEnd', id: executeStageId, durationMs: Date.now() - executeStageStart, ok: false });
                        executeStageId = null;
                    }
                    return `Error: repeated tool failures (${consecutiveToolFailures}). Last error: ${lastToolError}`;
                }
                continue;
            }
            work.push({ role: 'assistant', content: jsonText });
            work.push({ role: 'system', content: 'Output must be JSON with type="tool" or type="final".' });
        }
        if (verifyStageId) {
            onEvent?.({ type: 'activityEnd', id: verifyStageId, durationMs: Date.now() - verifyStageStart, ok: false });
        }
        if (executeStageId) {
            onEvent?.({ type: 'activityEnd', id: executeStageId, durationMs: Date.now() - executeStageStart, ok: false });
        }
        return 'Max steps reached.';
    }
}
exports.Agent = Agent;
//# sourceMappingURL=Agent.js.map
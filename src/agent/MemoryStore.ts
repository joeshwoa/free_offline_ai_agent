import * as vscode from 'vscode';

export class MemoryStore {
    constructor(private context: vscode.ExtensionContext) { }

    public getGlobal(key: string): any {
        return this.context.globalState.get(key);
    }

    public async updateGlobal(key: string, value: any): Promise<void> {
        await this.context.globalState.update(key, value);
    }

    public getWorkspace(key: string): any {
        return this.context.workspaceState.get(key);
    }

    public async updateWorkspace(key: string, value: any): Promise<void> {
        await this.context.workspaceState.update(key, value);
    }

    public async clearGlobal(): Promise<void> {
        // Memento keys not easily listable without knowing them or keeping track.
        // We will just clear known keys if strictly tracked, but for generic usage: 
        // VS Code doesn't expose Memento iteration.
        // We can store a "memory" object as a single key "freeAgent_memory".
        await this.context.globalState.update("freeAgent_memory", {});
    }

    public async clearWorkspace(): Promise<void> {
        await this.context.workspaceState.update("freeAgent_memory", {});
    }

    // High level API
    public async store(scope: 'global' | 'workspace', key: string, value: string) {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get<any>("freeAgent_memory", {});
        memory[key] = value;
        await target.update("freeAgent_memory", memory);
    }

    public retrieve(scope: 'global' | 'workspace', key: string): string | undefined {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get<any>("freeAgent_memory", {});
        return memory[key];
    }

    public list(scope: 'global' | 'workspace'): string[] {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get<any>("freeAgent_memory", {});
        return Object.keys(memory);
    }
}

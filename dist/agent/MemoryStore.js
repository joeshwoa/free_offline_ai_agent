"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MemoryStore = void 0;
class MemoryStore {
    constructor(context) {
        this.context = context;
    }
    getGlobal(key) {
        return this.context.globalState.get(key);
    }
    async updateGlobal(key, value) {
        await this.context.globalState.update(key, value);
    }
    getWorkspace(key) {
        return this.context.workspaceState.get(key);
    }
    async updateWorkspace(key, value) {
        await this.context.workspaceState.update(key, value);
    }
    async clearGlobal() {
        // Memento keys not easily listable without knowing them or keeping track.
        // We will just clear known keys if strictly tracked, but for generic usage: 
        // VS Code doesn't expose Memento iteration.
        // We can store a "memory" object as a single key "freeAgent_memory".
        await this.context.globalState.update("freeAgent_memory", {});
    }
    async clearWorkspace() {
        await this.context.workspaceState.update("freeAgent_memory", {});
    }
    // High level API
    async store(scope, key, value) {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get("freeAgent_memory", {});
        memory[key] = value;
        await target.update("freeAgent_memory", memory);
    }
    retrieve(scope, key) {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get("freeAgent_memory", {});
        return memory[key];
    }
    list(scope) {
        const target = scope === 'global' ? this.context.globalState : this.context.workspaceState;
        const memory = target.get("freeAgent_memory", {});
        return Object.keys(memory);
    }
}
exports.MemoryStore = MemoryStore;
//# sourceMappingURL=MemoryStore.js.map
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
exports.RuntimeCatalog = void 0;
const os = __importStar(require("os"));
class RuntimeCatalog {
    static target() {
        return { platform: os.platform(), arch: os.arch() };
    }
    static patternsFor(target) {
        const p = target.platform;
        const a = target.arch;
        const isArm64 = a === 'arm64' || a === 'aarch64';
        const isX64 = a === 'x64' || a === 'amd64';
        if (p === 'win32') {
            // Prefer zip on Windows
            return [
                /windows.*(amd64|x86_64).*\.zip$/i,
                /win.*(amd64|x86_64).*\.zip$/i,
                /windows.*(amd64|x86_64).*\.exe$/i,
            ];
        }
        if (p === 'darwin') {
            if (isArm64) {
                return [
                    /darwin.*arm64.*\.tgz$/i,
                    /darwin.*arm64.*\.zip$/i,
                    /darwin.*arm64$/i, // raw binary without extension
                    /ollama.*darwin.*arm64/i,
                ];
            }
            if (isX64) {
                return [
                    /darwin.*(amd64|x86_64).*\.tgz$/i,
                    /darwin.*(amd64|x86_64).*\.zip$/i,
                    /darwin.*(amd64|x86_64)$/i,
                    /ollama.*darwin.*(amd64|x86_64)/i,
                ];
            }
        }
        // linux
        if (isArm64) {
            return [
                /linux.*arm64.*\.tgz$/i,
                /linux.*arm64.*\.zip$/i,
                /linux.*arm64$/i,
                /ollama.*linux.*arm64/i,
            ];
        }
        if (isX64) {
            return [
                /linux.*(amd64|x86_64).*\.tgz$/i,
                /linux.*(amd64|x86_64).*\.zip$/i,
                /linux.*(amd64|x86_64)$/i,
                /ollama.*linux.*(amd64|x86_64)/i,
            ];
        }
        // fallback (rare)
        return [/ollama/i];
    }
    static pickAsset(assets, target) {
        const patterns = this.patternsFor(target);
        for (const pat of patterns) {
            const found = assets.find(a => pat.test(a.name));
            if (found)
                return found;
        }
        return undefined;
    }
}
exports.RuntimeCatalog = RuntimeCatalog;
//# sourceMappingURL=RuntimeCatalog.js.map
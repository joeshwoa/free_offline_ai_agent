import * as os from 'os';

export type GitHubAsset = {
  name: string;
  browser_download_url: string;
  size?: number;
};

export type RuntimeTarget = {
  platform: NodeJS.Platform;
  arch: string;
};

export class RuntimeCatalog {
  static target(): RuntimeTarget {
    return { platform: os.platform(), arch: os.arch() };
  }

  static patternsFor(target: RuntimeTarget): RegExp[] {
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

  static pickAsset(assets: GitHubAsset[], target: RuntimeTarget): GitHubAsset | undefined {
    const patterns = this.patternsFor(target);
    for (const pat of patterns) {
      const found = assets.find(a => pat.test(a.name));
      if (found) return found;
    }
    return undefined;
  }
}

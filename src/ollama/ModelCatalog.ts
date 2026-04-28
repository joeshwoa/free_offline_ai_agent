export interface ModelSpec {
  id: string;
  family: 'qwen' | 'llama' | 'starcoder' | 'deepseek' | 'other';
  sizeLabel: string;
  recommendRam: number;
  diskGB: number;
  supportsVision: boolean;
  description?: string;
}

export class ModelCatalog {
  public static readonly RECOMMENDED_MODELS: ModelSpec[] = [
    { id: 'qwen2.5-coder:1.5b', family: 'qwen', sizeLabel: '1.5B', recommendRam: 4, diskGB: 1.5, supportsVision: false, description: 'Fast for small tasks' },
    { id: 'qwen2.5-coder:3b',   family: 'qwen', sizeLabel: '3B',   recommendRam: 8, diskGB: 2.8, supportsVision: false, description: 'Balanced speed/quality' },
    { id: 'qwen2.5-coder:7b',   family: 'qwen', sizeLabel: '7B',   recommendRam: 16, diskGB: 4.5, supportsVision: false, description: 'Strong coding performance' },
    { id: 'qwen2.5-coder:14b',  family: 'qwen', sizeLabel: '14B',  recommendRam: 24, diskGB: 9.0, supportsVision: false, description: 'High performance' },

    { id: 'llama3.1:8b',       family: 'llama', sizeLabel: '8B',   recommendRam: 16, diskGB: 4.0, supportsVision: false, description: 'General reasoning' },

    { id: 'starcoder2:3b',     family: 'starcoder', sizeLabel: '3B', recommendRam: 8,  diskGB: 2.5, supportsVision: false, description: 'Small StarCoder2' },
    { id: 'starcoder2:7b',     family: 'starcoder', sizeLabel: '7B', recommendRam: 16, diskGB: 6.0, supportsVision: false, description: 'Good quality code model' },

    { id: 'deepseek-coder:6.7b', family: 'deepseek', sizeLabel: '6.7B', recommendRam: 16, diskGB: 5.5, supportsVision: false, description: 'DeepSeek Coder' },
    { id: 'deepseek-r1:7b',      family: 'deepseek', sizeLabel: '7B',   recommendRam: 16, diskGB: 6.0, supportsVision: false, description: 'R1 distilled (reasoning)' },

    { id: 'llava:7b', family: 'other', sizeLabel: '7B', recommendRam: 16, diskGB: 4.5, supportsVision: true, description: 'Vision model' }
  ];

  static getRecommended(ramGB: number): ModelSpec[] {
    return this.RECOMMENDED_MODELS.filter(m => m.recommendRam <= ramGB);
  }

  static getSpec(id: string): ModelSpec | undefined {
    return this.RECOMMENDED_MODELS.find(m => m.id === id);
  }
}

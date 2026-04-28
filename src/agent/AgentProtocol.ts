export interface ToolCall {
    type: "tool";
    name: string;
    args: any;
}

export interface FinalResponse {
    type: "final";
    message: string;
}

export type AgentMessage = ToolCall | FinalResponse;

export interface ToolResult {
    role: "tool";
    name: string;
    content: string; // JSON string of result
    ok: boolean;
}

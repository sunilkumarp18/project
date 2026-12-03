import type { Config } from "../config.ts";

export type Role = "system" | "user" | "assistant";
export interface Msg {
    role: Role;
    content: string;
}

export interface Backend {
    kind: "openai" | "anthropic";
    baseUrl: string;
    model: string;
    apiKey?: string;
    label: string;
}

async function probe(baseUrl: string, ms = 900): Promise<string[] | null> {
    try {
        const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, { signal: AbortSignal.timeout(ms) });
        if (!res.ok) return null;
        const body = (await res.json()) as { data?: Array<{ id?: string }> };
        return (body.data ?? []).map((m) => m.id ?? "").filter(Boolean);
    } catch {
        return null;
    }
}

/**
 * Choose a brain:
 *  1. a local llama.cpp / ollama server (fully offline),
 *  2. a cloud key from the environment,
 *  3. null -> the deterministic rule parser handles the request.
 */
export async function resolveBackend(cfg: Config): Promise<Backend | null> {
    if (cfg.llm.provider === "off") return null;

    const localCandidates = cfg.llm.baseUrl
        ? [cfg.llm.baseUrl]
        : ["http://127.0.0.1:8080/v1", "http://127.0.0.1:11434/v1"];

    if (cfg.llm.provider === "auto" || cfg.llm.provider === "local") {
        for (const base of localCandidates) {
            const models = await probe(base);
            if (models) {
                return {
                    kind: "openai",
                    baseUrl: base.replace(/\/$/, ""),
                    // The server advertises its own alias; ignore a stale config name.
                    model: models.includes(cfg.llm.model) ? cfg.llm.model : (models[0] ?? "necro"),
                    label: `local ${base}`,
                };
            }
        }
        if (cfg.llm.provider === "local") return null;
    }

    if (cfg.llm.provider === "anthropic" || cfg.llm.provider === "auto") {
        const key = process.env.ANTHROPIC_API_KEY;
        if (key) {
            return {
                kind: "anthropic",
                baseUrl: "https://api.anthropic.com/v1",
                model: cfg.llm.model?.startsWith("claude") ? cfg.llm.model : "claude-3-5-haiku-latest",
                apiKey: key,
                label: "anthropic",
            };
        }
    }
    if (cfg.llm.provider === "openai" || cfg.llm.provider === "auto") {
        const key = process.env[cfg.llm.apiKeyEnv || "OPENAI_API_KEY"];
        if (key) {
            return {
                kind: "openai",
                baseUrl: (cfg.llm.baseUrl || "https://api.openai.com/v1").replace(/\/$/, ""),
                model: cfg.llm.model || "gpt-4o-mini",
                apiKey: key,
                label: "openai",
            };
        }
    }
    // A cloud key is only ever used when the user explicitly asked for "auto".
    // provider "local" stays offline even if API keys exist in the environment.
    const groq = process.env.GROQ_API_KEY;
    if (groq && cfg.llm.provider === "auto") {
        return {
            kind: "openai",
            baseUrl: "https://api.groq.com/openai/v1",
            model: cfg.llm.model || "llama-3.1-8b-instant",
            apiKey: groq,
            label: "groq",
        };
    }
    return null;
}

/** One completion. Throws on transport/HTTP errors so callers can fall back. */
export async function chatOnce(cfg: Config, backend: Backend, messages: Msg[]): Promise<string> {
    const maxTokens = cfg.llm.maxTokens ?? 400;
    const temperature = cfg.llm.temperature ?? 0.2;
    if (backend.kind === "anthropic") {
        const system = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
        const rest = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role, content: m.content }));
        const res = await fetch(`${backend.baseUrl}/messages`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "x-api-key": backend.apiKey ?? "",
                "anthropic-version": "2023-06-01",
            },
            body: JSON.stringify({ model: backend.model, system, messages: rest, max_tokens: maxTokens, temperature }),
            signal: AbortSignal.timeout(60000),
        });
        if (!res.ok) throw new Error(`anthropic HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const body = (await res.json()) as { content?: Array<{ text?: string }> };
        return (body.content ?? []).map((c) => c.text ?? "").join("").trim();
    }

    const send = async (jsonMode: boolean) => {
        const payload: Record<string, unknown> = { model: backend.model, messages, max_tokens: maxTokens, temperature, stream: false };
        // Grammar-constrained JSON keeps a small local model from replying in prose.
        if (jsonMode) payload.response_format = { type: "json_object" };
        return fetch(`${backend.baseUrl}/chat/completions`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                ...(backend.apiKey ? { authorization: `Bearer ${backend.apiKey}` } : {}),
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(60000),
        });
    };

    let res = await send(true);
    // Older servers reject response_format; retry plainly rather than failing the turn.
    if (res.status === 400 || res.status === 422) res = await send(false);
    if (!res.ok) throw new Error(`${backend.label} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return (body.choices?.[0]?.message?.content ?? "").trim();
}

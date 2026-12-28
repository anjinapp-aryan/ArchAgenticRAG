export interface DescribedError {
  /** Short heading for the inline error. */
  title: string;
  /** What the server said, unchanged. */
  message: string;
  /** What the user can do next, when we know. */
  hint?: string;
}

const NO_PROVIDER = /no configured llm provider/i;

/**
 * Turn a backend error message into something the user can act on. Unknown errors pass through
 * unchanged, so nothing is hidden.
 */
export function describeProviderError(message: string, fallbackTitle: string): DescribedError {
  if (NO_PROVIDER.test(message)) {
    return {
      title: "No LLM provider is configured",
      message,
      hint:
        "Add a key for one provider (GROQ_API_KEY, GEMINI_API_KEY, NVIDIA_API_KEY or OPENROUTER_API_KEY) " +
        "to the server's .env and restart it. Or enter ollama as the provider override if it runs locally.",
    };
  }
  return { title: fallbackTitle, message };
}

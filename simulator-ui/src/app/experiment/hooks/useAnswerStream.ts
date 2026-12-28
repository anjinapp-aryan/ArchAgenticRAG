"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { readAnswerStream, readErrorDetail } from "@/lib/answer-stream";

interface GenerateRequest {
  prompt: string;
  body: Record<string, unknown>;
}

/** Streams one answer from `/api/chat`. A new request or an unmount aborts the previous one. */
export function useAnswerStream(onError: (message: string) => void) {
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [stopped, setStopped] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  /** Ends the request but keeps the text received so far. */
  const stop = useCallback(() => {
    if (!abortRef.current) return;
    setStopped(true);
    abortRef.current.abort();
  }, []);

  const generate = useCallback(
    async ({ prompt, body }: GenerateRequest) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setAnswer("");
      setError(null);
      setStopped(false);
      setIsLoading(true);
      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, messages: [{ role: "user", content: prompt }] }),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(await readErrorDetail(res));
        await readAnswerStream(res.body, {
          onText: (delta) => {
            if (abortRef.current === controller) setAnswer((prev) => prev + delta);
          },
        });
      } catch (err) {
        if (controller.signal.aborted || abortRef.current !== controller) return;
        const message = err instanceof Error ? err.message : String(err);
        setError(message);
        onError(message);
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
          setIsLoading(false);
        }
      }
    },
    [onError]
  );

  return { answer, error, isLoading, stopped, generate, stop };
}

export type DocStatus = "queued" | "processing" | "ready" | "failed";

export interface DocumentInfo {
  id: string;
  name: string;
  mime: string;
  version: number;
  status: DocStatus;
  error: string | null;
  size_bytes: string;
  page_count: number | null;
  chunk_count: number | null;
  summary: string | null;
  suggested_questions: string[] | null;
  created_at: string;
  updated_at: string;
}

export interface Citation {
  n: number;
  documentId: string;
  documentName: string;
  version: number;
  pageStart: number | null;
  pageEnd: number | null;
  text: string;
}

export type MessageStatus = "answered" | "not_found" | "unverified" | "removed" | "error" | null;

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: MessageStatus;
  citations: Citation[];
  created_at: string;
}

export interface Conversation {
  id: string;
  title: string;
  updated_at: string;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: isForm || !init.body ? init.headers : { "content-type": "application/json", ...init.headers },
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface AskHandlers {
  onMeta: (conversationId: string) => void;
  onDelta: (text: string) => void;
  onReplace: (text: string) => void;
  onDone: (message: ChatMessage) => void;
  onError: (error: string) => void;
}

// POST + server-sent events. EventSource only does GET, so we read the stream ourselves.
export async function ask(
  body: { question: string; conversationId?: string; documentIds?: string[] },
  handlers: AskHandlers,
  signal?: AbortSignal,
) {
  const res = await fetch("/api/chat/ask", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    handlers.onError(data.error ?? "Couldn't reach the server");
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let split;
    while ((split = buffer.indexOf("\n\n")) !== -1) {
      const raw = buffer.slice(0, split);
      buffer = buffer.slice(split + 2);
      const event = /^event: (.*)$/m.exec(raw)?.[1];
      const data = /^data: (.*)$/m.exec(raw)?.[1];
      if (!event || !data) continue;
      const payload = JSON.parse(data);
      if (event === "meta") handlers.onMeta(payload.conversationId);
      else if (event === "delta") handlers.onDelta(payload.text);
      else if (event === "replace") handlers.onReplace(payload.text);
      else if (event === "done") handlers.onDone(payload.message);
      else if (event === "error") handlers.onError(payload.error);
    }
  }
}

export function formatPages(start: number | null, end: number | null) {
  if (!start) return null;
  return start === end || !end ? `p. ${start}` : `pp. ${start}-${end}`;
}

export function formatSize(bytes: string | number) {
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

"use client";

import { useEffect, useRef, useState } from "react";
import { formatPages, type ChatMessage, type Citation, type DocumentInfo } from "@/lib/api";
import { AnswerText } from "./AnswerText";

interface Props {
  messages: ChatMessage[];
  pending: { question: string; answer: string } | null;
  documents: DocumentInfo[];
  scope: string[];
  onScopeChange: (ids: string[]) => void;
  onSend: (question: string) => void;
  onCite: (c: Citation) => void;
  error: string | null;
}

export function ChatPanel({ messages, pending, documents, scope, onScopeChange, onSend, onCite, error }: Props) {
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const readyDocs = documents.filter((d) => d.status === "ready");

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages.length, pending?.answer]);

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const q = input.trim();
    if (!q || pending) return;
    setInput("");
    onSend(q);
  }

  const empty = !messages.length && !pending;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
          {empty && <EmptyState hasDocs={readyDocs.length > 0} />}
          {messages.map((m) => (
            <MessageView key={m.id} message={m} onCite={onCite} />
          ))}
          {pending && (
            <>
              <UserBubble text={pending.question} />
              <div className="text-[15px] text-stone-800">
                {pending.answer ? (
                  <AnswerText text={pending.answer} citations={[]} onCite={onCite} streaming />
                ) : (
                  <p className="animate-pulse text-sm text-stone-500">Searching your documents...</p>
                )}
              </div>
            </>
          )}
          {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div ref={bottom} />
        </div>
      </div>

      <form onSubmit={submit} className="border-t border-stone-200 bg-white px-4 py-3">
        <div className="mx-auto max-w-3xl">
          <ScopePicker documents={readyDocs} scope={scope} onChange={onScopeChange} />
          <div className="mt-2 flex items-end gap-2">
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              placeholder={readyDocs.length ? "Ask a question about your documents" : "Upload a document to start"}
              disabled={!readyDocs.length}
              className="max-h-40 min-h-[42px] flex-1 resize-none rounded-lg border border-stone-300 px-3 py-2.5 text-sm outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 disabled:bg-stone-50"
            />
            <button
              type="submit"
              disabled={!input.trim() || !!pending || !readyDocs.length}
              className="h-[42px] rounded-lg bg-teal-700 px-4 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50"
            >
              Ask
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

function EmptyState({ hasDocs }: { hasDocs: boolean }) {
  return (
    <div className="py-16 text-center">
      <h2 className="text-lg font-semibold">{hasDocs ? "Ask anything about your documents" : "Start by uploading a document"}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-stone-500">
        Answers come only from your files. Every statement links to the passage it came from, and if the answer
        isn&apos;t in your documents you&apos;ll be told so instead of getting a guess.
      </p>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-stone-800 px-4 py-2 text-sm text-white">
        {text}
      </p>
    </div>
  );
}

function MessageView({ message, onCite }: { message: ChatMessage; onCite: (c: Citation) => void }) {
  if (message.role === "user") return <UserBubble text={message.content} />;

  if (message.status === "removed") {
    return <p className="text-sm italic text-stone-400">{message.content}</p>;
  }
  if (message.status === "error") {
    return <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{message.content}</p>;
  }

  return (
    <div className="text-[15px] text-stone-800">
      {message.status === "not_found" ? (
        <div className="rounded-lg border border-stone-200 bg-stone-100/60 px-4 py-3 text-sm text-stone-700">
          <AnswerText text={message.content} citations={message.citations} onCite={onCite} />
        </div>
      ) : (
        <AnswerText text={message.content} citations={message.citations} onCite={onCite} />
      )}

      {message.status === "unverified" && (
        <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          This answer doesn&apos;t point to any passage in your documents, so it can&apos;t be checked. Treat it with
          caution.
        </p>
      )}

      {message.citations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {message.citations.map((c) => (
            <button
              key={c.n}
              onClick={() => onCite(c)}
              className="flex max-w-full items-center gap-1.5 rounded-md border border-stone-200 bg-white px-2 py-1 text-xs text-stone-600 hover:border-teal-600"
            >
              <span className="font-semibold text-teal-700">{c.n}</span>
              <span className="truncate">{c.documentName}</span>
              {formatPages(c.pageStart, c.pageEnd) && (
                <span className="shrink-0 text-stone-400">{formatPages(c.pageStart, c.pageEnd)}</span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ScopePicker({
  documents,
  scope,
  onChange,
}: {
  documents: DocumentInfo[];
  scope: string[];
  onChange: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  if (documents.length < 2) return null;
  const label = scope.length
    ? `Searching ${scope.length} of ${documents.length} documents`
    : `Searching all ${documents.length} documents`;

  return (
    <div className="relative text-xs">
      <button type="button" onClick={() => setOpen(!open)} className="text-stone-500 hover:text-stone-800">
        {label} ▾
      </button>
      {open && (
        <div className="absolute bottom-6 z-10 max-h-64 w-72 overflow-y-auto rounded-lg border border-stone-200 bg-white p-2 shadow-lg">
          <button
            type="button"
            onClick={() => onChange([])}
            className="mb-1 w-full rounded px-2 py-1 text-left font-medium hover:bg-stone-100"
          >
            All documents
          </button>
          {documents.map((d) => (
            <label key={d.id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-stone-100">
              <input
                type="checkbox"
                checked={scope.includes(d.id)}
                onChange={(e) => onChange(e.target.checked ? [...scope, d.id] : scope.filter((id) => id !== d.id))}
              />
              <span className="truncate">{d.name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

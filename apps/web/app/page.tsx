"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ChatPanel } from "@/components/ChatPanel";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { SourcePanel } from "@/components/SourcePanel";
import {
  api,
  ApiError,
  ask,
  type ChatMessage,
  type Citation,
  type Conversation,
  type DocumentInfo,
} from "@/lib/api";

export default function Workspace() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<{ question: string; answer: string } | null>(null);
  const [citation, setCitation] = useState<Citation | null>(null);
  const [scope, setScope] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const handleAuthError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError && err.status === 401) router.replace("/login");
      else throw err;
    },
    [router],
  );

  const loadDocuments = useCallback(async () => {
    try {
      const { documents } = await api<{ documents: DocumentInfo[] }>("/documents");
      setDocuments(documents);
      // drop deleted documents from the search scope
      setScope((s) => s.filter((id) => documents.some((d) => d.id === id)));
    } catch (err) {
      handleAuthError(err);
    }
  }, [handleAuthError]);

  const loadConversations = useCallback(async () => {
    const { conversations } = await api<{ conversations: Conversation[] }>("/chat/conversations");
    setConversations(conversations);
  }, []);

  const openConversation = useCallback(async (id: string) => {
    const data = await api<{ messages: ChatMessage[] }>(`/chat/conversations/${id}`);
    setActiveId(id);
    setMessages(data.messages);
    setCitation(null);
    setError(null);
    setSidebarOpen(false);
  }, []);

  useEffect(() => {
    api<{ user: { email: string } }>("/auth/me")
      .then(({ user }) => {
        setEmail(user.email);
        loadDocuments();
        loadConversations();
      })
      .catch(handleAuthError);
  }, [handleAuthError, loadDocuments, loadConversations]);

  // Poll while something is being processed so the status updates on its own.
  const processing = documents.some((d) => d.status === "queued" || d.status === "processing");
  const missingSummary = documents.some(
    (d) => d.status === "ready" && !d.summary && Date.now() - new Date(d.updated_at).getTime() < 120_000,
  );
  useEffect(() => {
    if (!processing && !missingSummary) return;
    const timer = setInterval(loadDocuments, 2000);
    return () => clearInterval(timer);
  }, [processing, missingSummary, loadDocuments]);

  async function onDocumentsChanged() {
    await loadDocuments();
    // a delete may have wiped answers in the open conversation
    if (activeId) openConversation(activeId).catch(() => newChat());
  }

  function newChat() {
    setActiveId(null);
    setMessages([]);
    setCitation(null);
    setError(null);
    setSidebarOpen(false);
  }

  async function send(question: string) {
    if (pending) return;
    setError(null);
    setPending({ question, answer: "" });
    let conversationId = activeId;

    await ask(
      { question, conversationId: activeId ?? undefined, documentIds: scope.length ? scope : undefined },
      {
        onMeta: (id) => {
          conversationId = id;
          setActiveId(id);
        },
        onDelta: (text) => setPending((p) => (p ? { ...p, answer: p.answer + text } : p)),
        onReplace: (text) => setPending((p) => (p ? { ...p, answer: text } : p)),
        onDone: () => {},
        onError: (msg) => setError(msg),
      },
    ).catch(() => setError("Lost the connection while answering. Try again."));

    // Reload from the server so we show exactly what was stored, citations included.
    if (conversationId) {
      const data = await api<{ messages: ChatMessage[] }>(`/chat/conversations/${conversationId}`);
      setMessages(data.messages);
    }
    setPending(null);
    loadConversations();
  }

  async function deleteConversation(id: string) {
    await api(`/chat/conversations/${id}`, { method: "DELETE" });
    if (id === activeId) newChat();
    loadConversations();
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  if (!email) {
    return <div className="flex h-screen items-center justify-center text-sm text-stone-400">Loading...</div>;
  }

  return (
    <div className="flex h-screen overflow-hidden">
      <aside
        className={`${
          sidebarOpen ? "flex" : "hidden"
        } absolute inset-y-0 left-0 z-20 w-80 flex-col border-r border-stone-200 bg-white md:static md:flex`}
      >
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <span className="font-semibold tracking-tight">DocuChat</span>
          <button onClick={() => setSidebarOpen(false)} className="text-stone-500 md:hidden" aria-label="Close menu">
            ✕
          </button>
        </div>

        <DocumentsPanel documents={documents} onChange={onDocumentsChanged} onAsk={(q) => send(q)} />

        <section className="max-h-[35%] border-t border-stone-200">
          <div className="flex items-center justify-between px-4 pt-3">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Chats</h2>
            <button onClick={newChat} className="text-xs font-medium text-teal-700 hover:underline">
              New chat
            </button>
          </div>
          <ul className="mt-2 max-h-48 overflow-y-auto px-2 pb-2">
            {conversations.map((c) => (
              <li key={c.id} className="group flex items-center">
                <button
                  onClick={() => openConversation(c.id)}
                  className={`flex-1 truncate rounded-md px-2 py-1.5 text-left text-sm ${
                    c.id === activeId ? "bg-stone-100 font-medium" : "hover:bg-stone-50"
                  }`}
                >
                  {c.title}
                </button>
                <button
                  onClick={() => deleteConversation(c.id)}
                  className="px-2 text-xs text-stone-400 opacity-0 hover:text-red-700 group-hover:opacity-100"
                  aria-label="Delete chat"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>

        <div className="flex items-center justify-between border-t border-stone-200 px-4 py-3 text-xs text-stone-500">
          <span className="truncate">{email}</span>
          <button onClick={logout} className="hover:text-stone-800">
            Log out
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3 md:hidden">
          <button onClick={() => setSidebarOpen(true)} className="text-sm text-stone-600">
            ☰ Documents
          </button>
        </header>
        <ChatPanel
          messages={messages}
          pending={pending}
          documents={documents}
          scope={scope}
          onScopeChange={setScope}
          onSend={send}
          onCite={setCitation}
          error={error}
        />
      </main>

      {citation && (
        <div className="absolute inset-0 z-30 flex md:static md:inset-auto">
          <SourcePanel citation={citation} documents={documents} onClose={() => setCitation(null)} />
        </div>
      )}
    </div>
  );
}

"use client";

import { useRef, useState } from "react";
import { api, formatSize, type DocumentInfo } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md";
const MAX_MB = 25;

interface Props {
  documents: DocumentInfo[];
  onChange: () => void;
  onAsk: (question: string) => void;
}

export function DocumentsPanel({ documents, onChange, onAsk }: Props) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);

  async function uploadFiles(files: FileList | File[], replaceId?: string) {
    setNotice(null);
    for (const file of Array.from(files)) {
      if (file.size > MAX_MB * 1024 * 1024) {
        setNotice({ kind: "error", text: `${file.name} is larger than ${MAX_MB} MB.` });
        continue;
      }
      setUploading((u) => [...u, file.name]);
      try {
        const form = new FormData();
        form.append("file", file);
        const path = replaceId ? `/documents/${replaceId}/versions` : "/documents";
        const result = await api<{ unchanged: boolean; document: DocumentInfo }>(path, { method: "POST", body: form });
        if (result.unchanged) {
          setNotice({ kind: "info", text: `${file.name} is identical to the version you already have.` });
        } else if (result.document.version > 1) {
          setNotice({
            kind: "info",
            text: `${file.name} uploaded as version ${result.document.version}. Answers now come only from this version.`,
          });
        }
      } catch (err) {
        setNotice({ kind: "error", text: `${file.name}: ${err instanceof Error ? err.message : "upload failed"}` });
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
        onChange();
      }
    }
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 pt-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Documents</h2>
        <span className="text-xs text-stone-400">{documents.length}</span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
        }}
        onClick={() => fileInput.current?.click()}
        className={`mx-4 mt-3 cursor-pointer rounded-lg border border-dashed px-3 py-4 text-center text-sm transition ${
          dragging ? "border-teal-600 bg-teal-50" : "border-stone-300 hover:border-stone-400 hover:bg-stone-50"
        }`}
      >
        <p className="font-medium text-stone-700">Drop files or click to upload</p>
        <p className="mt-0.5 text-xs text-stone-500">PDF, DOCX, TXT, MD. Same name = new version.</p>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) uploadFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {notice && (
        <p
          className={`mx-4 mt-2 rounded-md px-3 py-2 text-xs ${
            notice.kind === "error" ? "bg-red-50 text-red-700" : "bg-teal-50 text-teal-800"
          }`}
        >
          {notice.text}
        </p>
      )}

      <ul className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-4">
        {uploading.map((name) => (
          <li key={`up-${name}`} className="rounded-md px-2 py-2 text-sm text-stone-500">
            Uploading {name}...
          </li>
        ))}
        {documents.map((doc) => (
          <DocumentRow key={doc.id} doc={doc} onChange={onChange} onAsk={onAsk} onReplace={uploadFiles} />
        ))}
        {!documents.length && !uploading.length && (
          <li className="px-2 py-6 text-center text-sm text-stone-400">No documents yet.</li>
        )}
      </ul>
    </section>
  );
}

function DocumentRow({
  doc,
  onChange,
  onAsk,
  onReplace,
}: {
  doc: DocumentInfo;
  onChange: () => void;
  onAsk: (q: string) => void;
  onReplace: (files: FileList, id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const replaceInput = useRef<HTMLInputElement>(null);

  async function remove() {
    await api(`/documents/${doc.id}`, { method: "DELETE" });
    onChange();
  }

  const busy = doc.status === "queued" || doc.status === "processing";

  return (
    <li className="rounded-md hover:bg-stone-100">
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-2 px-2 py-2 text-left">
        <StatusDot status={doc.status} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium" title={doc.name}>
            {doc.name}
          </span>
          <span className="block text-xs text-stone-500">
            {busy
              ? "Reading and indexing..."
              : doc.status === "failed"
                ? "Couldn't process this file"
                : [
                    `v${doc.version}`,
                    doc.page_count ? `${doc.page_count} pages` : null,
                    formatSize(doc.size_bytes),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
          </span>
        </span>
      </button>

      {open && (
        <div className="space-y-2 px-2 pb-3 pl-6 text-xs">
          {doc.error && <p className="rounded bg-red-50 px-2 py-1.5 text-red-700">{doc.error}</p>}
          {doc.summary && <p className="leading-relaxed text-stone-600">{doc.summary}</p>}
          {doc.status === "ready" && !doc.summary && (
            <p className="text-stone-400">No summary yet.</p>
          )}
          {doc.suggested_questions?.length ? (
            <div className="space-y-1">
              <p className="font-medium text-stone-500">Try asking</p>
              {doc.suggested_questions.map((q) => (
                <button
                  key={q}
                  onClick={() => onAsk(q)}
                  className="block w-full rounded border border-stone-200 bg-white px-2 py-1 text-left text-stone-700 hover:border-teal-600"
                >
                  {q}
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex gap-3 pt-1">
            <button onClick={() => replaceInput.current?.click()} className="text-teal-700 hover:underline">
              Upload new version
            </button>
            <input
              ref={replaceInput}
              type="file"
              accept={ACCEPT}
              hidden
              onChange={(e) => {
                if (e.target.files?.length) onReplace(e.target.files, doc.id);
                e.target.value = "";
              }}
            />
            {confirming ? (
              <span className="flex gap-2">
                <button onClick={remove} className="font-medium text-red-700 hover:underline">
                  Delete for good
                </button>
                <button onClick={() => setConfirming(false)} className="text-stone-500 hover:underline">
                  Cancel
                </button>
              </span>
            ) : (
              <button onClick={() => setConfirming(true)} className="text-red-700 hover:underline">
                Delete
              </button>
            )}
          </div>
          {confirming && (
            <p className="text-stone-500">
              This removes the document, everything extracted from it, and any answers that quoted it.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function StatusDot({ status }: { status: DocumentInfo["status"] }) {
  const color = {
    ready: "bg-teal-600",
    failed: "bg-red-600",
    queued: "bg-amber-400 animate-pulse",
    processing: "bg-amber-400 animate-pulse",
  }[status];
  return <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${color}`} aria-label={status} />;
}

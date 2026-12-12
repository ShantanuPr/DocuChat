import { formatPages, type Citation, type DocumentInfo } from "@/lib/api";

export function SourcePanel({
  citation,
  documents,
  onClose,
}: {
  citation: Citation;
  documents: DocumentInfo[];
  onClose: () => void;
}) {
  const current = documents.find((d) => d.id === citation.documentId);
  const outdated = current && current.version !== citation.version;
  const pages = formatPages(citation.pageStart, citation.pageEnd);

  return (
    <aside className="flex w-full flex-col border-l border-stone-200 bg-white md:w-96">
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Source {citation.n}</p>
          <p className="truncate text-sm font-medium" title={citation.documentName}>
            {citation.documentName}
          </p>
          <p className="text-xs text-stone-500">
            {[pages, `version ${citation.version}`].filter(Boolean).join(" · ")}
          </p>
        </div>
        <button onClick={onClose} className="rounded px-2 py-1 text-sm text-stone-500 hover:bg-stone-100" aria-label="Close">
          ✕
        </button>
      </div>

      {outdated && (
        <p className="mx-4 mt-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
          This excerpt is from version {citation.version}. The document is now on version {current.version}, so this
          answer may be out of date. Ask again to get an answer from the new version.
        </p>
      )}

      <pre className="m-4 flex-1 overflow-auto whitespace-pre-wrap rounded-md bg-stone-50 p-3 font-mono text-xs leading-relaxed text-stone-800">
        {citation.text}
      </pre>
    </aside>
  );
}

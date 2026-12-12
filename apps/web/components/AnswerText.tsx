import { Fragment } from "react";
import type { Citation } from "@/lib/api";

// Answers are short markdown-ish text: paragraphs, "- " lists, **bold** and [n]
// citations. Rendering it ourselves into React elements means nothing from a
// document or the model can ever be injected as HTML.
export function AnswerText({
  text,
  citations,
  onCite,
  streaming = false,
}: {
  text: string;
  citations: Citation[];
  onCite: (c: Citation) => void;
  streaming?: boolean;
}) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className="space-y-3 leading-relaxed">
      {blocks.map((block, i) => {
        const lines = block.split("\n");
        const isList = lines.every((l) => /^\s*([-*]|\d+\.)\s+/.test(l) || !l.trim());
        if (isList) {
          return (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {lines
                .filter((l) => l.trim())
                .map((l, j) => (
                  <li key={j}>
                    <Inline text={l.replace(/^\s*([-*]|\d+\.)\s+/, "")} citations={citations} onCite={onCite} streaming={streaming} />
                  </li>
                ))}
            </ul>
          );
        }
        return (
          <p key={i}>
            {lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Inline text={l.replace(/^#+\s*/, "")} citations={citations} onCite={onCite} streaming={streaming} />
              </Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}

function Inline({
  text,
  citations,
  onCite,
  streaming,
}: {
  text: string;
  citations: Citation[];
  onCite: (c: Citation) => void;
  streaming: boolean;
}) {
  const parts = text.split(/(\[\d+\]|\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, i) => {
        const cite = /^\[(\d+)\]$/.exec(part);
        if (cite) {
          const citation = citations.find((c) => c.n === Number(cite[1]));
          if (!citation) {
            // sources arrive when the answer is complete; until then show the bare marker
            return streaming ? (
              <span key={i} className="text-xs text-stone-400">
                {part}
              </span>
            ) : null;
          }
          return (
            <button
              key={i}
              onClick={() => onCite(citation)}
              title={`${citation.documentName}${citation.pageStart ? `, page ${citation.pageStart}` : ""}`}
              className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-teal-100 px-1 align-text-top text-[11px] font-semibold text-teal-800 hover:bg-teal-200"
            >
              {cite[1]}
            </button>
          );
        }
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={i}>{part.slice(2, -2)}</strong>;
        }
        return <Fragment key={i}>{part}</Fragment>;
      })}
    </>
  );
}

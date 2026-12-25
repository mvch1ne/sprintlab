// ─── MathText / MathFormula — Offline KaTeX Renderer for Telemetry UI ─────────
// Renders compile-time LaTeX strings cleanly using KaTeX (bundled offline).
import { Fragment, useMemo } from 'react';
import katex from 'katex';

interface MathFormulaProps {
  tex: string;
  displayMode?: boolean;
  className?: string;
}

/** Render a standalone LaTeX expression via KaTeX. */
export function MathFormula({
  tex,
  displayMode = true,
  className = '',
}: MathFormulaProps) {
  const html = useMemo(
    () =>
      katex.renderToString(tex, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
      }),
    [tex, displayMode],
  );

  return (
    <span
      className={className}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Render prose that may contain inline LaTeX delimited by `$...$`.
 * Plain text segments render normally; `$...$` segments render via inline KaTeX.
 */
export function MathText({ text }: { text: string }) {
  const parts = useMemo(() => {
    const out: Array<{ kind: 'text' | 'math'; value: string }> = [];
    const regex = /\$([^$]+)\$/g;
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > last) {
        out.push({ kind: 'text', value: text.slice(last, match.index) });
      }
      out.push({ kind: 'math', value: match[1] });
      last = regex.lastIndex;
    }
    if (last < text.length) {
      out.push({ kind: 'text', value: text.slice(last) });
    }
    return out;
  }, [text]);

  return (
    <>
      {parts.map((p, idx) =>
        p.kind === 'math' ? (
          <MathFormula
            key={idx}
            tex={p.value}
            displayMode={false}
            className="inline-block align-baseline text-[1.02em]"
          />
        ) : (
          <Fragment key={idx}>{p.value}</Fragment>
        ),
      )}
    </>
  );
}

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import { METRIC_CATALOG, type MetricInfoEntry } from '../telemetry/metricCatalog';

describe('METRIC_CATALOG LaTeX & documentation integrity', () => {
  const entries = Object.entries(METRIC_CATALOG) as Array<[string, MetricInfoEntry]>;

  it('parses every formula through KaTeX without errors', () => {
    for (const [key, entry] of entries) {
      if (!entry.formula) continue;
      expect(
        () =>
          katex.renderToString(entry.formula!, {
            displayMode: true,
            throwOnError: true,
            strict: 'ignore',
          }),
        `Invalid LaTeX in METRIC_CATALOG.${key}.formula: ${entry.formula}`,
      ).not.toThrow();
    }
  });

  it('parses every inline $...$ expression in prose and leaves no raw underscore math outside $...$', () => {
    for (const [key, entry] of entries) {
      for (const field of ['summary', 'typical', 'optimization'] as const) {
        const text = entry[field];
        if (!text) continue;
        const regex = /\$([^$]+)\$/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(text)) !== null) {
          expect(
            () =>
              katex.renderToString(match![1], {
                displayMode: false,
                throwOnError: true,
                strict: 'ignore',
              }),
            `Invalid inline LaTeX in METRIC_CATALOG.${key}.${field}: ${match[1]}`,
          ).not.toThrow();
        }
        const stripped = text.replace(regex, '');
        expect(
          stripped,
          `Unexpected raw underscore outside $...$ in METRIC_CATALOG.${key}.${field}`,
        ).not.toMatch(/[A-Za-z]_[A-Za-z{]/);
      }
    }
  });

  it('resolves every docPath anchor to a real heading in docs/biomechanics.md', () => {
    const bioPath = path.resolve(
      __dirname,
      '../../../../../docs/biomechanics.md',
    );
    const bio = readFileSync(bioPath, 'utf8');
    const headings = new Set(
      [...bio.matchAll(/^#{1,6}\s+(.+)$/gm)].map((m) =>
        m[1]
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, '')
          .replace(/\s+/g, '-'),
      ),
    );
    for (const [key, entry] of entries) {
      const [page, anchor] = entry.docPath.split('#');
      if (page === '/biomechanics') {
        expect(
          headings.has(anchor),
          `Missing heading #${anchor} in docs/biomechanics.md for METRIC_CATALOG.${key}`,
        ).toBe(true);
      }
    }
  });
});

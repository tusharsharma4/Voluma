// Source-checked selections for featured editions. Each fits on the smallest preview page.
export const featuredQuotes: Readonly<Partial<Record<number, string>>> = {
  // https://academic.macmillan.com/academictrade/9780374533557/thinkingfastandslow/
  5000004: 'The mental work that produces impressions, intuitions, and many decisions goes on in silence in our mind.',
  // https://www.gutenberg.org/files/158/158-h/158-h.htm
  158: 'Seldom, very seldom, does complete truth belong to any human disclosure…',
  // https://www.gutenberg.org/cache/epub/64317/pg64317-images.html
  64317: 'So we beat on, boats against the current, borne back ceaselessly into the past.',
};

export const frontMatter = /^(?:contents|table of contents|preface|foreword|dedication|copyright|transcriber|etymology|extracts|acknowledg(?:e)?ments|bibliography|index)\b/i;
const numberedEntry = /(?:^|\s)\d{1,3}[.)]\s+(?=\p{Lu})/gu;
const runningHeading = /(?:^|\n)\s*(?:chapter|volume|part|book)\s+[ivxlcdm\d]+\b[^\n]*$/gim;
const sentences = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('en', { granularity: 'sentence' }) : null;

export function selectPreviewQuote(pages: Iterable<string>) {
  let best: string | null = null;
  let bestScore = -Infinity;
  for (const page of pages) {
    const text = page.trim();
    if (!text || frontMatter.test(text) || /\.{3,}\s*\d|<\d{1,4}>/.test(text) ||
      [...text.matchAll(numberedEntry)].length >= 2 || [...text.matchAll(runningHeading)].length >= 2) continue;
    for (const block of text.split(/\n\s*\n/)) {
      const prose = block.replace(runningHeading, '').replace(/\s+/g, ' ').trim();
      if (frontMatter.test(prose)) continue;
      const segments = sentences
        ? Array.from(sentences.segment(prose), ({ segment }) => segment)
        : prose.match(/[^.!?]+[.!?]+[”’"']?/g) ?? [];
      for (const segment of segments) {
        const line = segment.trim();
        const words = line.match(/\p{L}+(?:['’\-]\p{L}+)*/gu)?.length ?? 0;
        if (line.length < 36 || line.length > 125 || words < 8 || words > 23 ||
          !/^[“"‘'\p{Lu}]/u.test(line) || !/[.!?][”’"']?$/u.test(line) ||
          /\b(?:project gutenberg|all rights reserved|printed in|isbn)\b/i.test(line)) continue;
        const balance = Math.abs(line.length - 90) / 10;
        const score = (/[;—]/.test(line) ? 2 : 0) + (/,/.test(line) ? 1 : 0) - balance;
        if (score > bestScore) {
          best = line;
          bestScore = score;
        }
      }
    }
  }
  return best;
}

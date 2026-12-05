export function HomeMarquee({ lines }: { lines: readonly string[] }) {
  return (
    <div className="manifesto-bar" data-viewport-motion>
      <div className="marquee">
        {[0, 1].map((copy) => (
          <div key={copy} aria-hidden={copy === 1 || undefined}>
            {lines.map((line) => (
              <span key={line}><i aria-hidden="true">✳</i>{line}</span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

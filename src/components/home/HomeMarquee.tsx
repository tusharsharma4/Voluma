import { useRef } from 'react';
import { ensureGsap, gsap, ScrollTrigger, useGSAP } from '../../lib/motion';

export function HomeMarquee({ lines }: { lines: readonly string[] }) {
  const barRef = useRef<HTMLDivElement>(null);

  useGSAP(() => {
    const bar = barRef.current;
    if (!bar) return;
    ensureGsap();

    const mm = gsap.matchMedia();
    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const track = bar.querySelector<HTMLElement>('.marquee');
      const stars = bar.querySelectorAll<HTMLElement>('i');
      if (!track) return;

      // Drive direction & velocity boost from ScrollTrigger without touching React state.
      let dir = 1;
      const boostTo = gsap.quickTo(track, 'x', { duration: 0.45, ease: 'power3.out' });
      const rotTo = stars.length > 0
        ? gsap.quickTo(stars, 'rotation', { duration: 0.5, ease: 'power2.out' })
        : null;
      let starAngle = 0;

      const trigger = ScrollTrigger.create({
        onUpdate: (self) => {
          const v = self.getVelocity();
          if (Math.abs(v) > 20) dir = v > 0 ? 1 : -1;
          const shift = Math.max(-42, Math.min(42, -v * 0.018));
          boostTo(shift);
          starAngle += dir * Math.min(18, Math.abs(v) * 0.008);
          rotTo?.(starAngle);
        },
      });

      return () => trigger.kill();
    });

    return () => mm.revert();
  }, { scope: barRef });

  return (
    <div ref={barRef} className="manifesto-bar" data-viewport-motion>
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

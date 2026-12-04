import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

interface BackToTopButtonProps {
  onScrollToTop: () => void;
  showAfterPixels?: number;
}

export function BackToTopButton({ onScrollToTop, showAfterPixels }: BackToTopButtonProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let showAt = Infinity;
    let wasVisible: boolean | undefined;
    const updateVisibility = () => {
      const nextVisible = window.scrollY >= showAt;
      if (nextVisible === wasVisible) return;
      wasVisible = nextVisible;
      setVisible(nextVisible);
    };
    const measure = () => {
      const scrollableHeight = document.documentElement.scrollHeight - window.innerHeight;
      showAt = scrollableHeight > 0 ? Math.min(scrollableHeight / 2, showAfterPixels ?? Infinity) : Infinity;
      updateVisibility();
    };

    measure();
    window.addEventListener('scroll', updateVisibility, { passive: true });
    window.addEventListener('resize', measure);
    const observer = new ResizeObserver(measure);
    observer.observe(document.body);

    return () => {
      window.removeEventListener('scroll', updateVisibility);
      window.removeEventListener('resize', measure);
      observer.disconnect();
    };
  }, [showAfterPixels]);

  if (!visible) return null;

  return (
    <button
      type="button"
      aria-label="Back to top"
      title="Back to top"
      onClick={() => {
        document.getElementById('main-content')?.focus({ preventScroll: true });
        onScrollToTop();
      }}
      className="fixed right-4 bottom-[calc(4.5rem_+_env(safe-area-inset-bottom))] z-30 grid h-11 w-11 cursor-pointer place-items-center rounded-full border border-[#d0c4be]/60 bg-[#fdf9f3] text-[#1c1c18] shadow-lg transition-colors hover:bg-[#f1e9df] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7d562d] sm:right-6 lg:bottom-6 dark:border-[#483e34] dark:bg-[#28241f] dark:text-[#f4efe6] dark:hover:bg-[#322d27]"
    >
      <ArrowUp className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

import { useEffect, useRef, useState, type ReactNode } from 'react';

type DeferredContentProps = {
  children: ReactNode;
  fallback: ReactNode;
  rootMargin?: string;
};

export default function DeferredContent({ children, fallback, rootMargin = '160px 0px' }: DeferredContentProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [shouldRender, setShouldRender] = useState(false);

  useEffect(() => {
    if (shouldRender) return undefined;
    const container = containerRef.current;
    if (!container) return undefined;
    if (typeof IntersectionObserver === 'undefined') {
      setShouldRender(true);
      return undefined;
    }

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setShouldRender(true);
      observer.disconnect();
    }, { rootMargin });
    observer.observe(container);
    return () => observer.disconnect();
  }, [rootMargin, shouldRender]);

  return <div ref={containerRef}>{shouldRender ? children : fallback}</div>;
}

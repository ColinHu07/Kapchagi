import { useEffect, useState, type RefObject } from 'react';

// A hidden tab and a scrolled-away player should both be idle.
export function useVisibleMedia(ref: RefObject<HTMLElement | null>, initial = false) {
  const [visible, setVisible] = useState(initial);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    let inView = !('IntersectionObserver' in window);
    const update = () => setVisible(!document.hidden && inView);
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    }) : undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange', update);
    if (!observer || document.hidden) update();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [ref]);
  return visible;
}

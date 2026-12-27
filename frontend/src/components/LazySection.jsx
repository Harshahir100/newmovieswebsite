// frontend/src/components/LazySection.jsx
import { useEffect, useRef, useState } from "react";

/**
 * Renders `children` only when the wrapper is within `rootMargin` of the viewport.
 * Shows `fallback` (e.g. a skeleton) until then. Disconnects after first reveal.
 */
export default function LazySection({
  children,
  fallback = null,
  rootMargin = "300px",
  className = "",
}) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    // If IntersectionObserver is unavailable, reveal immediately.
    if (typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [rootMargin]);

  return (
    <div ref={ref} className={className}>
      {visible ? children : fallback}
    </div>
  );
}
'use client';

import { useEffect, useRef } from 'react';

/**
 * A notice that scrolls itself into view. A server action's redirect drops the
 * #anchor, so without this a form's error lands at the top of a long page,
 * out of sight.
 */
export function AvisoVisible({ texto }: { texto: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'center' });
  }, [texto]);
  return (
    <p ref={ref} className="notice small">
      {texto}
    </p>
  );
}

'use client';

import type { SelectHTMLAttributes } from 'react';

/** A <select> that sends its form as soon as another option is picked: one tap on the phone, no "Guardar". */
export function SelectQueEnvia(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const TABS = [
  { href: '/micho', label: 'Micho Store' },
  { href: '/productos', label: 'Productos' },
  { href: '/ideas', label: 'Ideas' },
  { href: '/insumos', label: 'Insumos' },
  { href: '/canales', label: 'Canales' },
  { href: '/stock', label: 'Stock' },
  { href: '/maquinas', label: 'Máquinas' },
  { href: '/colores', label: 'Qué imprimo' },
  { href: '/calculadora', label: 'Calculadora' },
  { href: '/tasks', label: 'Tasks' },
  { href: '/prompts', label: 'Prompts' },
  { href: '/summary', label: 'Summary' },
  { href: '/contexts', label: 'Contextos' },
  { href: '/agents', label: 'Agentes' },
  { href: '/chat', label: 'Chat' },
  { href: '/harness', label: 'Harness' },
  { href: '/settings', label: 'Configuración' }
] as const;

/**
 * One of the three client components in the app, with the Mermaid renderer and
 * the chat. A layout does not receive the current pathname on the server, and
 * keeping the nav in the layout means a new page gets correct highlighting
 * without having to remember to pass its own route.
 *
 * aria-current is both the accessibility signal and the styling hook, so the
 * active tab cannot look selected without being announced as selected.
 */
export function Nav() {
  const pathname = usePathname();

  return (
    <nav className="tabs">
      {TABS.map(({ href, label }) => {
        // startsWith so a nested route such as /tasks/TASK-001 keeps its tab lit.
        const active = pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link key={href} href={href} className="tab" aria-current={active ? 'page' : undefined}>
            <span>{label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

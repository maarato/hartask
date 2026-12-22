import { NextResponse, type NextRequest } from 'next/server';
import { loadConfig } from '@/lib/hartask/config';
import { requestRefusal } from '@/lib/hartask/guard';

/**
 * One gate in front of every page, route and server action: the request must
 * name this machine, and a write from a browser must come from Hartask's own
 * pages. The reasoning, and what it does not stop, is in lib/hartask/guard.ts.
 *
 * In the Node runtime because the extra names live in hartask.config.json,
 * which the edge runtime cannot read. They are read at boot, like the port:
 * this module keeps its own copy of the config, which saving /settings does
 * not refresh, so the setting is shown read-only there.
 */
export function middleware(request: NextRequest) {
  const refusal = requestRefusal(
    { method: request.method, pathname: request.nextUrl.pathname, headers: request.headers },
    loadConfig().allowedHosts
  );
  if (!refusal) return NextResponse.next();
  return NextResponse.json({ error: refusal.error }, { status: refusal.status });
}

export const config = {
  runtime: 'nodejs',
  // Static build output carries nothing of the board.
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)']
};

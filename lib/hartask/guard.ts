/**
 * Who may reach this Hartask, and who may change it.
 *
 * Hartask has no accounts: the deal a local tool makes is that whoever reaches
 * the port is the person at the keyboard. Two kinds of request break that deal
 * without anyone at the keyboard choosing them, and both arrive through the
 * person's own browser:
 *
 * - **A page on another site that writes here.** A form, or a no-cors fetch in
 *   text/plain, needs no preflight, and every route used to parse such a body
 *   as JSON. Browsers mark these requests — Sec-Fetch-Site, and Origin on every
 *   write — so a write that says it comes from elsewhere is refused.
 * - **A page that rebinds its own domain to this machine.** After the rebind
 *   it is same-origin with itself, so Origin checks pass it — and it can read
 *   the answers, the whole board included. What it cannot change is the Host
 *   header, which still names its own domain. So every request, reads too, must
 *   name this machine: localhost, an IP address, or a name listed on purpose.
 *
 * An IP address is allowed as it is: a rebinding needs a domain to rebind, so a
 * Host that is a bare address was typed by someone who meant this machine. That
 * is what lets a phone on the network open the board by IP when the person
 * chose to listen there (`host` in the config).
 *
 * Programs that are not browsers send none of these headers and pass, as they
 * always have: curl, an agent, an MCP client. They could forge every header
 * anyway; what keeps them out is listening only on this machine, which is the
 * default.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

function hostnameOf(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function isIpAddress(hostname: string): boolean {
  if (hostname.startsWith('[') && hostname.endsWith(']')) return true; // IPv6, as URL writes it
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname);
}

/**
 * Whether a Host header names this machine. `allowed` holds the extra names a
 * person listed (`allowedHosts`). Both sides are compared by hostname alone:
 * a port on either is ignored, and so is case.
 */
export function isAllowedHost(host: string | null, allowed: readonly string[] = []): boolean {
  if (!host) return false;
  const hostname = hostnameOf(host);
  if (!hostname) return false;
  if (LOOPBACK.has(hostname) || hostname.endsWith('.localhost') || isIpAddress(hostname)) {
    return true;
  }
  return allowed.some((entry) => entry.trim() !== '' && hostnameOf(entry.trim()) === hostname);
}

export type Refusal = { status: number; error: string };

const OTHER_SITE: Refusal = {
  status: 403,
  error: 'Esta petición viene de otro sitio web. Hartask solo acepta cambios desde sus propias páginas.'
};

function unknownHost(host: string | null): Refusal {
  // The name without its port: that is what goes in the list.
  const name = (host && hostnameOf(host)) || host || '(ninguno)';
  return {
    status: 403,
    error:
      `Hartask no responde al nombre ${name}. Ábrelo como localhost o por IP, ` +
      'o añade ese nombre a HARTASK_ALLOWED_HOSTS si es a propósito.'
  };
}

/**
 * Why a browser-made write may not happen, or null when it may: what the
 * browser itself says about where the request comes from.
 *
 * The Origin is compared with the Host, or with the name a proxy forwarded: a
 * proxy that rewrites Host to its upstream (nginx's default) keeps the public
 * name in X-Forwarded-Host, which is what Next checks its own server actions
 * against. That name still has to be one this Hartask answers to, and a page
 * on another site cannot set the header without a preflight.
 */
export function crossSiteRefusal(headers: Headers, allowed: readonly string[] = []): Refusal | null {
  const site = headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return OTHER_SITE;

  const origin = headers.get('origin');
  if (origin === null) return null;
  // "null" is what a sandboxed frame or a file:// page sends.
  if (origin === 'null') return OTHER_SITE;
  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return OTHER_SITE;
  }
  if (originHost === headers.get('host')?.toLowerCase()) return null;
  const forwarded = headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase();
  if (forwarded && originHost === forwarded && isAllowedHost(forwarded, allowed)) return null;
  return OTHER_SITE;
}

/**
 * The media type exactly. A prefix would let `text/plain; x=application/json`
 * through, which is the shape a cross-site request without a preflight takes.
 */
export function isJson(headers: Headers): boolean {
  return (headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/json';
}

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Micho Store: the routes that take a file, and so a multipart body where the
 * rest of the API takes JSON. Only the type is excused. A form is the one
 * shape another site can send without a preflight, so the Host and the
 * same-site rules above it still decide who may upload.
 */
const UPLOADS = new Set(['/api/micho/insumos/foto']);

function isUpload(pathname: string, headers: Headers): boolean {
  const type = (headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  return UPLOADS.has(pathname) && type === 'multipart/form-data';
}

/**
 * The agent interface and the HTTP API: everything that speaks JSON. Checked
 * on the decoded path as well, because Next routes `/%61pi/tasks` to the same
 * handler as `/api/tasks`.
 */
function isApi(pathname: string): boolean {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // A malformed escape: judged by the path as it came.
  }
  return [pathname, decoded].some((path) => path === '/mcp' || path.startsWith('/api/'));
}

/** Whether a request carries a body, whatever it declares about it. */
function hasBody(headers: Headers): boolean {
  const length = headers.get('content-length');
  return (length !== null && length.trim() !== '0') || headers.get('transfer-encoding') !== null;
}

/**
 * The decision the middleware applies to every request.
 *
 * - Every request must name this machine in its Host header.
 * - A write from a browser must come from Hartask's own pages. Against a page
 *   on another site, this is the rule that holds.
 * - A write to the API that carries a body must declare it as JSON, and one
 *   that declares another type is refused even without a body. A browser can
 *   send a body with no type at all (an untyped Blob), so this is a second
 *   layer under the one above, not a replacement for it. A write with neither
 *   a body nor a type — `curl -X POST /api/harness` — passes. So does a form
 *   sent to one of the UPLOADS.
 * - The one exception is a peer's sync exchange: it arrives under the public
 *   name of the instance that serves it and carries the shared secret, which
 *   the route checks itself. A browser cannot attach that header to a
 *   cross-site request without a preflight this server never answers.
 */
export function requestRefusal(
  request: { method: string; pathname: string; headers: Headers },
  allowed: readonly string[] = []
): Refusal | null {
  const { method, pathname, headers } = request;
  const write = WRITES.has(method.toUpperCase());

  if (write && pathname === '/api/sync' && headers.get('authorization')) {
    return isJson(headers) ? null : { status: 415, error: 'El cuerpo tiene que ser JSON.' };
  }

  if (!isAllowedHost(headers.get('host'), allowed)) return unknownHost(headers.get('host'));
  if (!write) return null;

  const crossSite = crossSiteRefusal(headers, allowed);
  if (crossSite) return crossSite;

  const declared = headers.get('content-type') !== null;
  if (
    isApi(pathname) &&
    (declared || hasBody(headers)) &&
    !isJson(headers) &&
    !isUpload(pathname, headers)
  ) {
    return {
      status: 415,
      error: 'La API de Hartask recibe JSON: envía Content-Type: application/json.'
    };
  }
  return null;
}

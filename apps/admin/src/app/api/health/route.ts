export const dynamic = 'force-dynamic';

/** Liveness probe: no session, no API access, no secrets. */
export function GET() {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}

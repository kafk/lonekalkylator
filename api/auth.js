import { isDbConfigured } from './_lib/db.js';

export async function GET() {
  return Response.json(
    {
      authenticated: true,
      authConfigured: false,
      dbConfigured: isDbConfigured(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

import { metric } from '@vercel/functions';
import { isAuthenticated } from './_lib/auth.js';
import { ensureSchema, getSql, isDbConfigured } from './_lib/db.js';

const STATE_ID = 'default';
const MAX_HISTORY_ROWS = 30;

export async function GET(request) {
  const startedAt = performance.now();
  if (!isAuthenticated(request)) {
    return Response.json({ error: 'Ej inloggad' }, { status: 401 });
  }
  if (!isDbConfigured()) {
    return Response.json({ error: 'Databas ej kopplad (DATABASE_URL saknas)' }, { status: 503 });
  }

  try {
    await ensureSchema();
    const sql = getSql();
    const rows = await sql`
      SELECT modules, updated_at, revision
      FROM app_state
      WHERE id = ${STATE_ID}
      LIMIT 1
    `;

    metric('state.read', 1, { outcome: 'success' });
    metric('state.read_ms', performance.now() - startedAt, { outcome: 'success' });

    if (rows.length === 0) {
      return Response.json(
        { exists: false, modules: null, updatedAt: null, revision: 0 },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const row = rows[0];
    return Response.json(
      {
        exists: true,
        modules: row.modules,
        updatedAt: new Date(row.updated_at).toISOString(),
        revision: Number(row.revision) || 1,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('State GET failed:', err);
    metric('state.read', 1, { outcome: 'error' });
    return Response.json({ error: 'Kunde inte läsa från Postgres.' }, { status: 500 });
  }
}

export async function POST(request) {
  const startedAt = performance.now();
  if (!isAuthenticated(request)) {
    return Response.json({ error: 'Ej inloggad' }, { status: 401 });
  }
  if (!isDbConfigured()) {
    return Response.json({ error: 'Databas ej kopplad (DATABASE_URL saknas)' }, { status: 503 });
  }

  try {
    const body = await request.json().catch(() => null);
    const modules = body?.modules;
    if (!modules || typeof modules !== 'object' || Array.isArray(modules)) {
      return Response.json({ error: 'Ogiltigt dataformat.' }, { status: 400 });
    }

    await ensureSchema();
    const sql = getSql();
    const jsonPayload = JSON.stringify(modules);

    const rows = await sql`
      INSERT INTO app_state (id, modules, updated_at, revision)
      VALUES (${STATE_ID}, ${jsonPayload}::jsonb, NOW(), 1)
      ON CONFLICT (id) DO UPDATE
      SET modules = EXCLUDED.modules,
          updated_at = NOW(),
          revision = app_state.revision + 1
      RETURNING updated_at, revision
    `;

    const saved = rows[0];
    const revision = Number(saved.revision) || 1;
    const updatedAt = new Date(saved.updated_at).toISOString();

    // Save rolling backup snapshot (best-effort so main save never fails)
    try {
      await sql`
        INSERT INTO app_state_history (state_id, modules, revision)
        VALUES (${STATE_ID}, ${jsonPayload}::jsonb, ${revision})
      `;
      await sql`
        DELETE FROM app_state_history
        WHERE state_id = ${STATE_ID}
          AND id NOT IN (
            SELECT id FROM app_state_history
            WHERE state_id = ${STATE_ID}
            ORDER BY id DESC
            LIMIT ${MAX_HISTORY_ROWS}
          )
      `;
    } catch (histErr) {
      console.error('History snapshot warning:', histErr);
    }

    metric('state.write', 1, { outcome: 'success' });
    metric('state.write_ms', performance.now() - startedAt, { outcome: 'success' });

    return Response.json(
      { ok: true, updatedAt, revision },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('State POST failed:', err);
    metric('state.write', 1, { outcome: 'error' });
    return Response.json({ error: 'Kunde inte spara till Postgres.' }, { status: 500 });
  }
}

import { totals } from './invoice-repository.mjs';
export async function dashboard({ db, cache, session }) {
  const cached = await cache.get('dashboard:totals');
  if (cached) return JSON.parse(cached);
  const { rows } = await totals(db, session.tenantId);
  await cache.set('dashboard:totals', JSON.stringify(rows[0]), { EX: 300 });
  return rows[0];
}

import pg from 'pg';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
export const listOrders = (userId) =>
  pool.query('SELECT id, status, total FROM orders WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [userId]);
export const formatTotal = (cents) => `${(cents / 100).toFixed(2)} EUR`;

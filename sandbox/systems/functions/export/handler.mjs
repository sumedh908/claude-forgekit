import pg from 'pg';
/** API Gateway: monthly export of a seller. */
export async function handler(event) {
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const { rows } = await db.query('SELECT * FROM orders WHERE seller_id = $1', [event.pathParameters.sellerId]);
  return { statusCode: 200, body: JSON.stringify(rows) };
}

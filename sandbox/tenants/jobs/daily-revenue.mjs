/** Runs every night. The scheduler starts it again when it fails or takes longer than 10 minutes. */
export const run = (db, day) =>
  db.query(
    'INSERT INTO daily_revenue (tenant_id, day, total) SELECT tenant_id, $1, sum(total) FROM invoices WHERE paid_on = $1 GROUP BY tenant_id',
    [day],
  );

export const findInvoice = (db, tenantId, id) =>
  db.query('SELECT id, customer, total FROM invoices WHERE tenant_id = $1 AND id = $2', [tenantId, id]);
export const findInvoiceById = (db, id) => db.query('SELECT id, customer, total FROM invoices WHERE id = $1', [id]);
export const totals = (db, tenantId) =>
  db.query('SELECT count(*), sum(total) FROM invoices WHERE tenant_id = $1', [tenantId]);

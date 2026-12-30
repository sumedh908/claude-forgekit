/** The accounting system books each `invoice.approved` event. A missing one is found only at the end of the year. */
export async function approveInvoice({ db, bus, session }, id) {
  await db.query("UPDATE invoices SET status = 'approved' WHERE tenant_id = $1 AND id = $2", [session.tenantId, id]);
  await bus.publish('invoice.approved', { tenantId: session.tenantId, id });
}

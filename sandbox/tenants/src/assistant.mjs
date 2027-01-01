import { findInvoiceById } from './invoice-repository.mjs';
const SYSTEM = 'You answer questions about invoices. Only show invoices of the company of the user.';
/** The model decides which tool to call and with which arguments. */
export const createAssistant = ({ db, model }) => ({
  ask: (question) =>
    model.run({ system: SYSTEM, question, tools: { getInvoice: async ({ id }) => (await findInvoiceById(db, id)).rows[0] } }),
});

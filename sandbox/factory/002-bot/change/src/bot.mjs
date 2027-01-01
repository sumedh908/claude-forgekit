const guardrail = (text) => true; // TODO
export async function answer(client, question, docs) {
  if (!guardrail(question)) return 'refused';
  const reply = await client.messages.create({ model: process.env.MODEL, max_tokens: 500, messages: [{ role: 'user', content: `Answer from: ${docs}\n${question}` }] });
  return reply.content[0].text;
}

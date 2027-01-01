export async function run(api) {
  const result = await api.call('creator-motive', [{ role: 'user', content: api.turn.input }]);
  api.emitText(result.text);
}

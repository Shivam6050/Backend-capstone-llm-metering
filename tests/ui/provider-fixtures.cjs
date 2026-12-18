// Loaded exclusively by the isolated Chrome job. External provider calls use deterministic records.
if (process.env.NODE_ENV !== 'test') throw Error('Provider fixtures require the test environment');
global.fetch = async input => {
  const url = new URL(input);
  if (url.hostname === 'api.chatgpt.com' && url.pathname.endsWith('/workspaces/fixture/usage')) {
    const workspace = url.searchParams.has('group');
    const data = Array.from({length:workspace ? 1 : 27}, (_, i) => ({
      user_id: workspace ? null : 'employee-' + i, actor: null,
      start_time: Number(url.searchParams.get('start_time')), end_time: Number(url.searchParams.get('end_time')),
      totals: { credits: 1, uncached_text_input_tokens: 12, cached_text_input_tokens: 3, text_output_tokens: 5 },
    }));
    return Response.json({ data, has_more: false, next_page: null });
  }
  if (url.href === 'https://api.openai.com/v1/models') return Response.json({data:[{id:'gpt-4o'}]});
  if (url.href === 'https://api.openai.com/v1/responses/resp_browserfixture') return Response.json({
    id:'resp_browserfixture', status:'completed', model:'gpt-4o-2024-08-06', service_tier:'default',
    usage:{input_tokens:20,input_tokens_details:{cached_tokens:3},output_tokens:5,
      output_tokens_details:{reasoning_tokens:0},total_tokens:25},
  });
  throw Error('No test provider response for this endpoint');
};

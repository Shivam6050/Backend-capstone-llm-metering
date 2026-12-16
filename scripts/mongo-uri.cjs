// Keep the database selected by Prisma, the reporting driver and the importer identical.
function applicationUri(raw = process.env.MONGODB_URI) {
  const uri = raw?.trim();
  if (!uri) throw new Error('MONGODB_URI is missing in this environment.');
  const match = /^(mongodb(?:\+srv)?:\/\/[^/?#]+)\/?(\?[^#]*)?$/i.exec(uri);
  if (!match) return uri;
  const options = new URLSearchParams(match[2] || '');
  const keys = Array.from(options.keys(), key => key.toLowerCase());
  if (match[1].includes('@') && !keys.includes('authsource') && !keys.includes('authmechanism')) {
    options.set('authSource', 'admin');
  }
  const query = options.toString();
  return match[1] + '/llm_meter' + (query ? '?' + query : '');
}
module.exports = { applicationUri };

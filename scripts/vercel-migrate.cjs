// Preview releases must never migrate a shared production database.
const { spawnSync } = require('node:child_process');

function migrate(url) {
  const cli = require.resolve('prisma/build/index.js');
  function run(args) {
    const result = spawnSync(process.execPath, [cli, 'migrate', ...args], {
      encoding: 'utf8',
      env: { ...process.env, DATABASE_URL: url },
      timeout: 90000,
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.error) throw result.error;
    return result;
  }

  const initial = run(['deploy']);
  if (initial.status === 0 || !/\bP3005\b/.test(initial.stderr + initial.stdout)) {
    return initial.status ?? 1;
  }

  // Older installations used db push. Only adopt a database matching the
  // frozen initial data model, including its columns, indexes and relations.
  const diff = run(['diff', '--from-schema-datasource', 'prisma/schema.prisma',
    '--to-schema-datamodel', 'prisma/baselines/initial.prisma', '--exit-code']);
  if (diff.status !== 0) {
    console.error('Database differs from the initial migration or could not be inspected. Baseline was not recorded.');
    return 1;
  }
  if (run(['resolve', '--applied', '20261209000000_initial']).status !== 0) return 1;
  return run(['deploy']).status ?? 1;
}

if (process.env.VERCEL_ENV === 'production') {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DIRECT_URL;
  if (/^postgres(?:ql)?:\/\//i.test(url || '')) process.exitCode = migrate(url);
  else console.warn('Run npm run db:migrate in the release job or configure DIRECT_URL.');
}

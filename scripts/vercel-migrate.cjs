// Apply the repository's migrations once per production release. Preview builds
// must never run schema changes against a shared production database.
const { spawnSync } = require('node:child_process');

if (process.env.VERCEL_ENV === 'production') {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (/^postgres(?:ql)?:\/\//i.test(url || '')) {
    const result = spawnSync(process.execPath, [require.resolve('prisma/build/index.js'), 'migrate', 'deploy'], {
      stdio: 'inherit',
      timeout: 90000,
      env: { ...process.env, DATABASE_URL: url },
    });
    process.exitCode = result.status ?? 1;
  } else {
    console.warn('Build-time migration skipped. Run npm run db:migrate through the release job or configure MIGRATION_DATABASE_URL.');
  }
}

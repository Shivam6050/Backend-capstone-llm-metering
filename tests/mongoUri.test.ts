import { expect, it } from 'vitest';
const { applicationUri } = require('../scripts/mongo-uri.cjs');

it('selects the application database for cluster-only Atlas and replica set URIs', () => {
  expect(applicationUri('mongodb+srv://name:pw@cluster.example/?retryWrites=true')).toBe(
    'mongodb+srv://name:pw@cluster.example/llm_meter?retryWrites=true&authSource=admin');
  expect(applicationUri('mongodb://host1,host2?replicaSet=rs')).toBe(
    'mongodb://host1,host2/llm_meter?replicaSet=rs');
  expect(applicationUri('mongodb://name:pw@host/?authSource=custom')).toBe(
    'mongodb://name:pw@host/llm_meter?authSource=custom');
  const named = 'mongodb+srv://cluster.example/another?retryWrites=true';
  expect(applicationUri(named)).toBe(named);
});

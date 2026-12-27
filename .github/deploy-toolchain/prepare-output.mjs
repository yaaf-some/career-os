import { resolve } from 'node:path';
import { loadAndParseConfig } from '@cloudflare/config';
import { writeRootConfig, writeWorkerConfig } from '@cloudflare/build-output-utils';

const root = resolve(process.argv[2] ?? '');
const sha = process.env.GIT_SHA ?? '';
if (!/^[a-f0-9]{40}$/.test(sha) || process.argv.length !== 3) {
  throw new Error('Expected exact reviewed commit and isolated deployment directory.');
}
const context = { isPreview: false, mode: 'production' };
const { config } = await loadAndParseConfig(resolve(root, 'cloudflare.config.ts'), context);
const worker = config.worker;
if (
  Object.keys(config).length !== 1 ||
  worker?.name !== 'career-os' ||
  worker.entrypoint !== '../worker/src/index.ts' ||
  worker.workersDev !== false ||
  worker.previewUrls !== true ||
  worker.assets?.runWorkerFirst !== true ||
  worker.domains?.length !== 1 ||
  worker.domains[0] !== 'career.example.com' ||
  worker.env?.DB?.id !== '00000000-0000-4000-8000-000000000000' ||
  worker.env?.GIT_SHA?.value !== sha
) {
  throw new Error('Reviewed Cloudflare configuration did not match the deployment contract.');
}
await writeRootConfig({ root, buildContext: context, producer: { name: 'cf', version: '1.2.0' } });
await writeWorkerConfig({
  root,
  config: worker,
  manifest: { type: 'partial', mainModule: 'index.js', modules: {} },
});

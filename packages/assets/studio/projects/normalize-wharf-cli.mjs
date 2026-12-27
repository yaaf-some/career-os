// Produce a private candidate from a reviewed exported donor and the existing
// committed stock. This never registers, syncs, uploads, or replaces an asset.
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { loadManifest, PKG_DIR, REPO_ROOT } from '../../scripts/manifest.mjs';
import { normalizeWharf } from './wharf-normalize.mjs';

const [donorPath, donorSha256, candidatePath, extra] = process.argv.slice(2);
try {
  if (!donorPath || !donorSha256 || !candidatePath || extra)
    throw new Error('usage: normalize-wharf-cli.mjs DONOR_RAW_GLB DONOR_SHA256 PRIVATE_OUTPUT_GLB');
  const source = resolve(donorPath),
    stat = lstatSync(source);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8 * 1024 * 1024)
    throw new Error('invalid donor file');
  const output = join(realpathSync(dirname(resolve(candidatePath))), candidatePath.split(sep).at(-1));
  const rel = relative(realpathSync(REPO_ROOT), output);
  if (
    (!rel.startsWith(`..${sep}`) && rel !== '..') ||
    !output.endsWith('.glb') ||
    existsSync(output) ||
    existsSync(`${output}.receipt.json`)
  )
    throw new Error('output must be a fresh private GLB outside the repository');
  const manifest = loadManifest();
  const stock = manifest.assets['wheelhouse-dock'].export;
  if (stock.store !== 'repo') throw new Error('exact committed stock required');
  const result = await normalizeWharf({
    stock: readFileSync(join(PKG_DIR, stock.file)),
    donor: readFileSync(source),
    stockSha256: stock.sha256,
    donorSha256,
  });
  const replacementBytes =
    Object.values(manifest.assets).reduce((sum, item) => sum + item.export.bytes, 0) -
    stock.bytes +
    result.glb.length;
  if (!Number.isSafeInteger(replacementBytes) || replacementBytes > 2000000)
    throw new Error('manifest replacement exceeds existing model total budget');
  result.receipt.manifestReplacementBytes = replacementBytes; // arithmetic only; not a production build
  writeFileSync(output, result.glb, { flag: 'wx', mode: 0o600 });
  writeFileSync(`${output}.receipt.json`, `${JSON.stringify(result.receipt, null, 2)}\n`, {
    flag: 'wx',
    mode: 0o600,
  });
  console.log(JSON.stringify(result.receipt));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

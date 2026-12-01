import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

export async function load(url, context, nextLoad) {
  if (url.endsWith('.json') && !url.includes('node_modules')) {
    const content = await fs.readFile(fileURLToPath(url), 'utf-8');
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default ' + content + ';',
    };
  }
  if (url.endsWith('.css')) {
    return {
      format: 'module',
      shortCircuit: true,
      source: 'export default {};',
    };
  }
  if (url.endsWith('.jsx')) {
    const raw = await fs.readFile(fileURLToPath(url), 'utf-8');
    const { code } = await esbuild.transform(raw, {
      loader: 'jsx',
      jsx: 'automatic',
    });
    return {
      format: 'module',
      shortCircuit: true,
      source: code,
    };
  }
  return nextLoad(url, context);
}

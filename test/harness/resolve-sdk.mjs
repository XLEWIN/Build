// loader: rewrite bare 'sdk' / 'sdk/db' imports to the shim re-export
import { pathToFileURL } from 'node:url';
const shimUrl = pathToFileURL(new URL('./sdk-shim.mjs', import.meta.url).pathname).href;
export async function resolve(specifier, context, next) {
  if (specifier === 'sdk') return { url: shimUrl + '#sdk', shortCircuit: true };
  if (specifier === 'sdk/db') return { url: shimUrl + '#sdkdb', shortCircuit: true };
  return next(specifier, context);
}

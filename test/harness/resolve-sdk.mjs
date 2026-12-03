// loader: rewrite bare 'sdk' / 'sdk/db' imports to the shim
const shimUrl = new URL('./sdk-shim.mjs', import.meta.url).href;
export async function resolve(specifier, context, next) {
  if (specifier === 'sdk' || specifier === 'sdk/db') return { url: shimUrl, shortCircuit: true };
  return next(specifier, context);
}

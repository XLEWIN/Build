// node --import ./test/harness/register.mjs --test
// resolve 'sdk' / 'sdk/db' to shim for modules under test
import { register as regLoaders } from 'node:module';
import { pathToFileURL } from 'node:url';
const shim = pathToFileURL(new URL('./sdk-shim.mjs', import.meta.url).pathname).href;
regLoaders(new URL('./resolve-sdk.mjs', import.meta.url).href);

// node --import ./test/harness/register.mjs --test
import { register } from 'node:module';
register(new URL('./resolve-sdk.mjs', import.meta.url).href);

import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const realExec = promisify(childProcess.execFile);
const fakeEngine = fileURLToPath(new URL("fake-tectonic.mjs", import.meta.url));
const override = process.env.OPENAPPLY_TEX;
const substitute = () => { throw new Error("Expected the promisified TeX launcher"); };
Object.defineProperty(substitute, promisify.custom, {
  value(engine, args, options) {
    assert.equal(engine, resolve(override));
    return realExec(process.execPath, [fakeEngine, ...args], options);
  },
});
childProcess.execFile = substitute;
syncBuiltinESMExports();

const { texEngine, texToPdf } = await import("../../../src/pdf.ts");
assert.equal(texEngine(), override);
const [source, output, duration] = process.argv.slice(2);
try {
  const result = await texToPdf(source, output, duration === undefined ? undefined : Number(duration));
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

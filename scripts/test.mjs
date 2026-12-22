// Roda os testes com um TMPDIR só desta rodada e apaga tudo no fim. Cada teste cria um banco PGlite numa pasta
// temporária própria, e sem isto cada rodada deixava gigabytes em /tmp.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "recebefacil-tests-"));
const files = process.argv.slice(2);
// Concorrência limitada de propósito: cada arquivo de teste sobe um PGlite
// próprio (disco + memória). Sem teto, a suíte disputa recurso consigo mesma
// e falha de forma intermitente conforme a máquina — mesmo commit verde num
// run e vermelho no outro. Dois por vez é determinístico.
const child = spawn(join("node_modules", ".bin", "tsx"), ["--test", "--test-concurrency=2", ...(files.length ? files : ["lib/*.test.ts"])], {
  stdio: ["inherit", "pipe", "pipe"],
  shell: true,
  env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
});

let output = "";
for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => { output += chunk; process.stdout.write(chunk); });
const cleanup = () => rmSync(root, { recursive: true, force: true });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => {
  if (code) {
    const lines = output.split("\n").filter((line) => /not ok|AssertionError|actual:|expected:|error:|location:/.test(line)).slice(0, 25).join(" | ").slice(0, 1200);
    const loc = output.match(/location: '[^']*\/(lib\/[^':]+\.test\.ts):(\d+):\d+'/);
    if (loc) console.log(`::error file=${loc[1]},line=${loc[2]},title=test::${lines}`);
    else console.log(`::error title=test::${lines}`);
  }
  cleanup();
  process.exit(code ?? (signal ? 1 : 0));
});

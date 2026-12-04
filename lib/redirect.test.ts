import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as demo } from "../app/demo/route";
import { GET as leaveDemo } from "../app/demo/sair/route";
import { GET as signOut } from "../app/sair/route";

test("os redirecionamentos não levam o endereço interno do container", () => {
  const inside = "http://0.0.0.0:3000";
  assert.equal(demo().headers.get("location"), "/");
  assert.match(demo().headers.get("set-cookie") ?? "", /rf_demo=1/);
  assert.equal(leaveDemo().headers.get("location"), "/");
  assert.match(leaveDemo().headers.get("set-cookie") ?? "", /rf_demo=;/);
  assert.equal(signOut(new Request(`${inside}/sair?expirou=1`)).headers.get("location"), "/entrar?expirou=1");
  assert.equal(signOut(new Request(`${inside}/sair`)).headers.get("location"), "/entrar");
});

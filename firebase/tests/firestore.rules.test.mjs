import { readFileSync } from "node:fs";
import { test, before, after, beforeEach } from "node:test";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from "firebase/firestore";

const PROJECT_ID = "demo-agentupi-rules";
const FIRESTORE_RULES = readFileSync(new URL("../firestore.rules", import.meta.url), "utf8");
const [host, portStr] = (process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8080").split(":");
const port = Number(portStr);

let testEnv;

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: FIRESTORE_RULES,
      host,
      port,
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, "vault/main"), { status: "ACTIVE", balance_paise: 200000 });
    await setDoc(doc(db, "payments/p1"), { agent_id: "agt_demo", status: "SETTLED" });
    await setDoc(doc(db, "ledger/0000000001"), { type: "TOPUP", amount_paise: 200000 });
    await setDoc(doc(db, "audit/0000000001"), { event: "TOPUP", seq: 1 });
    await setDoc(doc(db, "policies/1"), { max_per_txn_paise: 50000 });
    await setDoc(doc(db, "payees/chai.corner@oksim"), { display_name: "Chai Corner", listed: true });
    await setDoc(doc(db, "agents/agt_demo"), { name: "Demo Agent" });
    await setDoc(doc(db, "daily/2026-12-06"), { vault_total_paise: 0 });
    await setDoc(doc(db, "agent_tokens/hash1"), { agent_id: "agt_demo" });
    await setDoc(doc(db, "idempotency/key1"), { payment_id: "p1", payload_hash: "abc" });
    await setDoc(doc(db, "velocity/agt_demo"), { attempts: [] });
    await setDoc(doc(db, "counters/ledger"), { next_seq: 1 });
    await setDoc(doc(db, "counters/audit_head"), { seq: 1, hash: "0" });
  });
});

after(async () => {
  if (testEnv) await testEnv.cleanup();
});

const OWNER_COLLECTIONS = [
  ["vault", "main"],
  ["payments", "p1"],
  ["ledger", "0000000001"],
  ["audit", "0000000001"],
  ["policies", "1"],
  ["payees", "chai.corner@oksim"],
  ["agents", "agt_demo"],
  ["daily", "2026-12-06"],
];

const NO_CLIENT_COLLECTIONS = [
  ["agent_tokens", "hash1"],
  ["idempotency", "key1"],
  ["velocity", "agt_demo"],
  ["counters", "ledger"],
  ["counters", "audit_head"],
];

test("anonymous denied reading owner collections", async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  for (const [col, id] of OWNER_COLLECTIONS) {
    await assertFails(getDoc(doc(db, col, id)));
  }
});

test("signed-in non-owner denied reading owner collections", async () => {
  const db = testEnv.authenticatedContext("user-1", { email: "user@example.com" }).firestore();
  for (const [col, id] of OWNER_COLLECTIONS) {
    await assertFails(getDoc(doc(db, col, id)));
  }
});

test("owner can read allowed collections", async () => {
  const db = testEnv.authenticatedContext("owner-1", { owner: true, email: "owner@example.com" }).firestore();
  for (const [col, id] of OWNER_COLLECTIONS) {
    await assertSucceeds(getDoc(doc(db, col, id)));
  }
});

test("anonymous cannot read no-client-access collections", async () => {
  const db = testEnv.unauthenticatedContext().firestore();
  for (const [col, id] of NO_CLIENT_COLLECTIONS) {
    await assertFails(getDoc(doc(db, col, id)));
  }
});

test("signed-in non-owner cannot read no-client-access collections", async () => {
  const db = testEnv.authenticatedContext("user-1", { email: "user@example.com" }).firestore();
  for (const [col, id] of NO_CLIENT_COLLECTIONS) {
    await assertFails(getDoc(doc(db, col, id)));
  }
});

test("owner cannot read agent_tokens or other no-client-access collections", async () => {
  const db = testEnv.authenticatedContext("owner-1", { owner: true, email: "owner@example.com" }).firestore();
  for (const [col, id] of NO_CLIENT_COLLECTIONS) {
    await assertFails(getDoc(doc(db, col, id)));
  }
});

test("nobody can write owner-readable collections", async () => {
  const anon = testEnv.unauthenticatedContext().firestore();
  const user = testEnv.authenticatedContext("user-1", { email: "user@example.com" }).firestore();
  const owner = testEnv.authenticatedContext("owner-1", { owner: true, email: "owner@example.com" }).firestore();
  for (const db of [anon, user, owner]) {
    await assertFails(setDoc(doc(db, "payments/new"), { agent_id: "x" }));
    await assertFails(updateDoc(doc(db, "vault/main"), { status: "FROZEN" }));
    await assertFails(deleteDoc(doc(db, "payees/chai.corner@oksim")));
  }
});

test("nobody can write no-client-access collections", async () => {
  const anon = testEnv.unauthenticatedContext().firestore();
  const user = testEnv.authenticatedContext("user-1", { email: "user@example.com" }).firestore();
  const owner = testEnv.authenticatedContext("owner-1", { owner: true, email: "owner@example.com" }).firestore();
  for (const db of [anon, user, owner]) {
    await assertFails(setDoc(doc(db, "agent_tokens/newhash"), { agent_id: "agt_demo" }));
    await assertFails(setDoc(doc(db, "idempotency/newkey"), { payment_id: "p1", payload_hash: "x" }));
    await assertFails(setDoc(doc(db, "velocity/agt_new"), { attempts: [] }));
    await assertFails(setDoc(doc(db, "counters/new"), { next_seq: 0 }));
  }
});

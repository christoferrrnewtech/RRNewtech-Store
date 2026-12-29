/**
 * Change the password of an account that can open /admin, without it being shown or written down.
 *
 * You type the new password twice, hidden, and it goes straight to Firebase. It is deliberately not
 * accepted on the command line: arguments are kept in shell history and visible to other programs.
 *
 * Run it after filling in .env.local (see .env.example). It changes the LIVE account:
 *
 *     npm run admin:password                                 # the store owner's account
 *     npm run admin:password -- --email=someone@example.com  # another staff account
 *
 * This is also how to recover a forgotten password: it doesn't ask for the old one.
 */

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { cert, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

const ROOT = process.cwd();
const MIN_LENGTH = 12;

// ── Load .env.local into process.env (so the npm script needs no extra flags) ─────────────────
function loadEnvLocal() {
  const path = join(ROOT, ".env.local");
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const [, key, rawValue] = m;
    if (process.env[key]) continue;
    process.env[key] = rawValue.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
}
loadEnvLocal();

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name} — set it in .env.local (see .env.example).`);
  return v;
}

/** Read `--key=value` off the command line. */
function flag(name: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3).trim() : "";
}

/**
 * Questions whose answers are never echoed.
 *
 * One readline interface stays open throughout, rather than one per question, because that is what
 * keeps the terminal from echoing: in a gap between two, anything typed early would show up.
 */
function hiddenQuestions(onCancel: () => void) {
  const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({
    input: process.stdin,
    output: nowhere,
    terminal: true,
    // Or the up arrow would bring an earlier answer back.
    historySize: 0,
  });
  rl.on("SIGINT", onCancel); // Ctrl+C
  rl.on("close", onCancel); // Ctrl+D
  return (question: string) =>
    new Promise<string>((resolve) => {
      // Drop anything typed before the question was asked, or it would end up in the answer.
      rl.write(null, { ctrl: true, name: "e" });
      rl.write(null, { ctrl: true, name: "u" });
      process.stdout.write(question);
      rl.question("", (answer) => {
        process.stdout.write("\n");
        resolve(answer);
      });
    });
}

/** Whether a password signs in, checked the way the site's own login does. */
async function signsIn(email: string, password: string): Promise<boolean> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${requireEnv("FIREBASE_WEB_API_KEY")}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: false }),
    },
  );
  if (res.ok) return true;
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  const reason = body.error?.message ?? `HTTP ${res.status}`;
  if (/^(INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND)/.test(reason)) return false;
  // Anything else (rate limit, disabled account) isn't an answer to the question.
  throw new Error(`Firebase couldn't check the password: ${reason}`);
}

/** What is wrong with a proposed password, or null when it will do. */
function problemWith(password: string): string | null {
  if (password.length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (password !== password.trim()) {
    return "It starts or ends with a space, which is easy to miss when signing in.";
  }
  return null;
}

async function main() {
  if (!process.stdin.isTTY) {
    throw new Error("Run this yourself in a terminal: the password has to be typed in.");
  }

  initializeApp({
    credential: cert({
      projectId: requireEnv("FIREBASE_PROJECT_ID"),
      clientEmail: requireEnv("FIREBASE_CLIENT_EMAIL"),
      privateKey: requireEnv("FIREBASE_PRIVATE_KEY").replace(/\\n/g, "\n"),
    }),
  });

  // The accounts the admin itself recognises, keyed by Firebase Auth uid (see lib/content.ts).
  const snap = await getFirestore().collection("R&RLandingPage").doc("users").get();
  const accounts = Object.entries(snap.data() ?? {}).map(([uid, v]) => ({
    uid,
    email: String(v?.email ?? "").toLowerCase(),
    role: String(v?.role ?? ""),
  }));

  const wanted = flag("email").toLowerCase();
  const matches = accounts.filter((a) => (wanted ? a.email === wanted : a.role === "admin"));
  if (matches.length !== 1) {
    const list = accounts.map((a) => `  ${a.email} (${a.role})`).join("\n");
    throw new Error(
      `${matches.length ? "More than one account matches" : "No matching account"}. ` +
        `Choose one with --email=. These can open the admin:\n${list}`,
    );
  }
  const [{ uid, role }] = matches;

  // The address people sign in with, which is Firebase Auth's rather than the profile's copy.
  const { email } = await getAuth().getUser(uid);
  if (!email) throw new Error("This account has no email address to sign in with.");

  console.log(`\nNew password for ${email} (${role}) on the live store.`);
  console.log(`At least ${MIN_LENGTH} characters, and not one you use anywhere else.`);
  console.log("Nothing appears while you type. Press Ctrl+C to stop.\n");

  let saving = false;
  const ask = hiddenQuestions(() => {
    console.log(
      saving
        ? "\nStopped while saving. Run this again to be sure which password is set."
        : "\nCancelled. Nothing was changed.",
    );
    process.exit(1);
  });

  for (;;) {
    const password = await ask("New password: ");
    const problem = problemWith(password);
    if (problem) {
      console.log(`${problem}\n`);
      continue;
    }
    if ((await ask("Type it again: ")) !== password) {
      console.log("Those didn't match. Start again.\n");
      continue;
    }
    if (await signsIn(email, password)) {
      console.log("That is the current password. Choose a new one.\n");
      continue;
    }

    saving = true;
    await getAuth().updateUser(uid, { password });
    if (!(await signsIn(email, password))) {
      throw new Error("Firebase accepted the change, but the new password doesn't sign in.");
    }
    break;
  }

  console.log("\nDone. The new password works, and the old one no longer does.");
  console.log("Anyone already signed in to the admin stays signed in for up to 8 hours.");
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(`\n${err instanceof Error ? err.message : err}`);
    process.exit(1);
  },
);

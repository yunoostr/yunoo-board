/**
 * Three roles by the name it runs under: `claude` and `codex` sign in and out as the real ones do,
 * and any other name is the service they sign in to, on 127.0.0.1. It prints its port, which the
 * agents read in `sign-in-port` in their home, and knows one code, GOOD-CODE.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const readline = require("node:readline");

const role = path.basename(process.argv[1]);
const args = process.argv.slice(2);
const home = process.env.HOME;
const say = (line) => process.stdout.write(`${line}\n`);

const ask = (route) =>
  new Promise((resolve) => {
    const port = fs.readFileSync(path.join(home, "sign-in-port"), "utf8").trim();
    http
      .get(`http://127.0.0.1:${port}${route}`, (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ ok: response.statusCode === 200, body }));
      })
      .on("error", () => resolve({ ok: false, body: "" }));
  });
const keep = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
};

const claude = async () => {
  const file = path.join(home, ".claude/.credentials.json");
  const token = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  const isSignedIn = token !== undefined || fs.existsSync(file);
  if (args[0] === "--version") return say("99.0.0 (Claude Code)");
  if (args[0] === "auth" && args[1] === "status") {
    say(JSON.stringify({ loggedIn: isSignedIn, authMethod: token ? "oauth_token" : "claude.ai" }));
    process.exitCode = isSignedIn ? 0 : 1;
    return;
  }
  if (args[0] === "auth" && args[1] === "logout") return fs.rmSync(file, { force: true });
  if (args[0] === "auth" && args[1] === "login") {
    // The real one keeps using a token it is given, whoever signs in.
    if (token !== undefined || process.env.BROWSER !== "true") process.exit(9);
    say("If the browser didn't open, visit:");
    say("https://claude.ai/oauth/authorize?code=true&state=trial");
    for await (const line of readline.createInterface({ input: process.stdin })) {
      const answer = await ask(`/claude?code=${encodeURIComponent(line.trim())}`);
      if (!answer.ok) process.exit(1);
      keep(file, answer.body);
      process.exit(0);
    }
    return;
  }
  // A turn: which account it runs as and what it signs in with, never the value.
  say(`signed in with ${token ? "a token" : isSignedIn ? "an account" : "nothing"}`);
};

const codex = async () => {
  const file = path.join(home, ".codex/auth.json");
  if (args[0] === "--version") return say("codex-cli 99.0.0");
  if (args[0] === "login" && args[1] === "status") {
    process.exitCode = fs.existsSync(file) ? 0 : 1;
    return process.stderr.write(fs.existsSync(file) ? "Logged in\n" : "Not logged in\n");
  }
  if (!args.includes("app-server") || args.includes("--help")) return say("");
  const send = (message) => say(JSON.stringify(message));
  for await (const line of readline.createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) continue;
    const reply = (result) => send({ id, result });
    if (method === "initialize") {
      reply({
        userAgent: "codex/99.0.0",
        codexHome: path.join(home, ".codex"),
        platformFamily: "unix",
        platformOs: "linux",
      });
    } else if (method === "account/login/start") {
      if (params.type !== "chatgptDeviceCode") process.exit(9);
      const loginId = "trial-login";
      const verificationUrl = "https://auth.openai.com/codex/device";
      reply({ type: "chatgptDeviceCode", loginId, verificationUrl, userCode: "TRIAL-CODE" });
      const poll = setInterval(async () => {
        const answer = await ask("/codex");
        if (!answer.ok) return;
        clearInterval(poll);
        keep(file, answer.body);
        send({
          method: "account/login/completed",
          params: { loginId, success: true, error: null },
        });
      }, 100);
    } else if (method === "account/read") {
      const account = { type: "chatgpt", email: "bots@example.invalid", planType: "plus" };
      reply({ account: fs.existsSync(file) ? account : null, requiresOpenaiAuth: true });
    } else if (method === "account/logout") {
      fs.rmSync(file, { force: true });
      reply({});
    } else {
      reply({});
    }
  }
};

const service = () => {
  let isApproved = false;
  http
    .createServer((request, response) => {
      const url = new URL(request.url, "http://127.0.0.1");
      // What the person does on the page that shows the device code.
      if (url.pathname === "/approve") isApproved = true;
      const isGiven =
        url.pathname === "/approve" ||
        (url.pathname === "/codex" && isApproved) ||
        (url.pathname === "/claude" && url.searchParams.get("code") === "GOOD-CODE");
      response.statusCode = isGiven ? 200 : 403;
      response.end(isGiven ? JSON.stringify({ trial: `FAKE-SECRET-${Date.now()}` }) : "");
    })
    .listen(0, "127.0.0.1", function () {
      say(this.address().port);
    });
};

if (role === "claude") void claude();
else if (role === "codex") void codex();
else service();

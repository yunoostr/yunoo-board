/**
 * A GitHub that reaches nothing real: run as `gh` it is GitHub CLI, otherwise the service, given a
 * folder for its repositories and certificate. It prints its port, a proxy to its own github.com.
 * `/approve` is the person on the page that shows the code; `/down` cuts the ways to end a key.
 */
const childProcess = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const net = require("node:net");
const path = require("node:path");

const args = process.argv.slice(2);
const TOKEN = /\b(?:gho_|github_pat_)\w+/;

const gh = async () => {
  const home = process.env.HOME;
  const file = path.join(home, ".config/gh/hosts.yml");
  const say = (line) => process.stdout.write(`${line}\n`);
  const fail = (line, code = 1) => {
    if (line) process.stderr.write(`${line}\n`);
    process.exit(code);
  };
  const ask = (method, route, token) =>
    new Promise((resolve) => {
      const port = fs.readFileSync(path.join(home, "github-port"), "utf8").trim();
      const headers = token ? { authorization: `Bearer ${token}` } : {};
      http
        .request(`http://127.0.0.1:${port}${route}`, { method, headers }, (response) => {
          let body = "";
          response.on("data", (chunk) => (body += chunk));
          response.on("end", () => resolve({ status: response.statusCode, body }));
        })
        .on("error", () => resolve({ status: 0, body: "" }))
        .end();
    });
  const kept = fs.existsSync(file) ? TOKEN.exec(fs.readFileSync(file, "utf8"))?.[0] : undefined;
  const keep = (token) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `github.com:\n    oauth_token: ${token}\n    user: trial-bots\n`, {
      mode: 0o600,
    });
  };
  const command = args.slice(0, 2).join(" ");
  if (args.includes("--help")) return say("--no-revoke --no-expiring --with-token");
  if (command === "auth token") return kept ? say(kept) : fail("no oauth token found");
  if (command === "auth git-credential") {
    if (args[2] !== "get") return;
    if (!kept) process.exit(1);
    return say(`protocol=https\nhost=github.com\nusername=trial-bots\npassword=${kept}`);
  }
  if (command === "auth login") {
    if (args.includes("--with-token")) {
      const token = fs.readFileSync(0, "utf8").trim();
      const { status } = await ask("GET", "/user", token);
      if (status !== 200) {
        fail(`error validating token: HTTP ${status}: Bad credentials (https://api.github.com/)`);
      }
      return keep(token);
    }
    process.stderr.write("\n! First copy your one-time code: TRIA-L123\n");
    process.stderr.write(
      "Open this URL to continue in your web browser: https://github.com/login/device\n",
    );
    for (;;) {
      const { status, body } = await ask("POST", "/device");
      if (status === 200) return keep(body);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  if (command === "auth logout") {
    if (!kept) fail("not logged in to any hosts");
    if (!args.includes("--no-revoke") && kept.startsWith("gho_")) {
      const { status } = await ask("DELETE", "/token", kept);
      if (status !== 204) fail(`failed to revoke token: HTTP ${status}`);
    }
    return fs.rmSync(file);
  }
  if (args[0] === "api") {
    if (!kept) fail("To get started with GitHub CLI, please run:  gh auth login", 4);
    const { status, body } = await ask("GET", "/user", kept);
    if (status !== 200) fail(status ? `gh: Bad credentials (HTTP ${status})` : "error connecting");
    const user = JSON.parse(body);
    return say(`${user.login}\n${user.id}\n${user.name ?? ""}`);
  }
  fail(`unknown command ${command}`);
};

const service = () => {
  const [folder] = args;
  // What a person made at GitHub for chosen repositories, and what a browser sign-in gives.
  const live = new Set([`github_pat_${"FAKEKEY".repeat(5)}`]);
  let isApproved = false;
  let isDown = false;
  let given = 0;
  const readBody = (request) =>
    new Promise((resolve) => {
      const chunks = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => resolve(Buffer.concat(chunks)));
    });
  const git = async (request, response, url) => {
    const [, password] = Buffer.from(
      (request.headers.authorization ?? "").replace("Basic ", ""),
      "base64",
    )
      .toString()
      .split(":");
    if (!live.has(password)) {
      response.writeHead(401, { "www-authenticate": 'Basic realm="GitHub"' });
      return response.end("Invalid username or token.");
    }
    const backend = childProcess.spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: folder,
        GIT_HTTP_EXPORT_ALL: "1",
        GIT_CONFIG_COUNT: "2",
        GIT_CONFIG_KEY_0: "safe.directory",
        GIT_CONFIG_VALUE_0: "*",
        GIT_CONFIG_KEY_1: "http.receivepack",
        GIT_CONFIG_VALUE_1: "true",
        REQUEST_METHOD: request.method,
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        CONTENT_TYPE: request.headers["content-type"] ?? "",
        HTTP_CONTENT_ENCODING: request.headers["content-encoding"] ?? "",
        REMOTE_USER: "trial-bots",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    backend.stdin.on("error", () => {});
    backend.stdin.end(await readBody(request));
    const chunks = [];
    for await (const chunk of backend.stdout) chunks.push(chunk);
    const output = Buffer.concat(chunks);
    const end = output.indexOf("\r\n\r\n");
    for (const line of output.subarray(0, end).toString().split("\r\n")) {
      const [name, value] = line.split(": ");
      if (name === "Status") response.statusCode = Number.parseInt(value, 10);
      else response.setHeader(name, value);
    }
    response.end(output.subarray(end + 4));
  };
  const answer = async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const token = (request.headers.authorization ?? "").replace("Bearer ", "");
    const end = (status, body = "") => {
      response.statusCode = status;
      response.end(body);
    };
    const route = `${request.method} ${url.pathname}`;
    if (route === "GET /approve") {
      isApproved = true;
      return end(200);
    }
    if (route === "GET /down") {
      isDown = true;
      return end(200);
    }
    if (route === "POST /device") {
      if (!isApproved) return end(403);
      isApproved = false;
      const key = `gho_FAKEKEY${String(++given).padStart(29, "0")}`;
      live.add(key);
      return end(200, key);
    }
    if (route === "GET /user") {
      if (!live.has(token)) return end(401);
      return end(
        200,
        JSON.stringify({ login: "trial-bots", id: 42, name: "Trial Bots", email: "PRIVATE-MAIL" }),
      );
    }
    if (route === "DELETE /token") {
      if (isDown) return end(503);
      return end(live.delete(token) ? 204 : 404);
    }
    if (route === "POST /credentials/revoke") {
      const { credentials } = JSON.parse(await readBody(request));
      // GitHub answers the same whether it revokes them or not.
      if (!isDown) for (const credential of credentials) live.delete(credential);
      return end(202);
    }
    return git(request, response, url);
  };

  const [key, certificate] = ["key.pem", "cert.pem"].map((name) => path.join(folder, name));
  childProcess.execFileSync(
    "openssl",
    `req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=github.com -addext subjectAltName=DNS:github.com,DNS:api.github.com -keyout ${key} -out ${certificate}`.split(
      " ",
    ),
    { stdio: "ignore" },
  );
  const secure = https.createServer(
    { key: fs.readFileSync(key), cert: fs.readFileSync(certificate) },
    answer,
  );
  secure.listen(0, "127.0.0.1", () => {
    const proxy = http.createServer(answer);
    proxy.on("connect", (request, socket, head) => {
      if (!/^(api\.)?github\.com:443$/.test(request.url)) return socket.destroy();
      const to = net.connect(secure.address().port, "127.0.0.1", () => {
        socket.write("HTTP/1.1 200 OK\r\n\r\n");
        to.write(head);
        to.pipe(socket).pipe(to);
      });
      to.on("error", () => socket.destroy());
      socket.on("error", () => to.destroy());
    });
    proxy.listen(0, "127.0.0.1", () => process.stdout.write(`${proxy.address().port}\n`));
  });
};

if (path.basename(process.argv[1]) === "gh") void gh();
else service();

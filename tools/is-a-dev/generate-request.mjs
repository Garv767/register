#!/usr/bin/env node
// Generate correctly-formatted is-a.dev subdomain request files for a project
// hosted on Vercel or Netlify, for the parent subdomains you already own
// (by default garv.is-a.dev and garv767.is-a.dev, both owned by Garv767).
//
// This tool ONLY writes JSON files locally and prints a ready-to-paste PR body.
// It does NOT open a pull request. You review the files and the website, then
// submit the PR yourself. See tools/is-a-dev/README.md for why.
//
// Usage:
//   node tools/is-a-dev/generate-request.mjs \
//     --project my-app --host vercel
//
//   node tools/is-a-dev/generate-request.mjs \
//     --project my-app --host netlify --netlify-site stellar-unicorn-123abc
//
// Options:
//   --project <label>        Required. The subdomain label (-> my-app.garv.is-a.dev).
//   --host vercel|netlify    Required. Deployment host.
//   --netlify-site <name>    Netlify site name (the "<name>.netlify.app" host).
//                            Defaults to "<project>.netlify.app".
//   --parents a,b            Comma list of parent subdomains you own.
//                            Default: "garv,garv767".
//   --owner <github-login>   GitHub username for owner.username. Default: Garv767.
//   --email <email>          owner.email. Default: garvrahut@gmail.com.
//   --cname <host>           Override the CNAME target (e.g. the project-specific
//                            host Vercel shows during verification,
//                            "xxxx.vercel-dns-0NN.com"). Omit to use the default.
//   --vercel-verify <spec>   If Vercel asks for domain verification, pass the token
//                            from the Vercel dashboard. Writes _vercel.*.json files
//                            with "vc-domain-verify=<fqdn>,<token>". Accepts a single
//                            token for all parents, OR per-parent pairs:
//                            "garv=abc123,garv767=def456". Omit to skip.
//   --preview <url>          Website preview URL for the PR body. Defaults to the
//                            deployment URL (https://<site>).
//   --purpose <text>         Website purpose line for the PR body.
//   --out <dir>              Output directory. Default: "domains".
//   --dry-run                Print what would be written; write nothing.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

function parseArgs(argv) {
    const args = {};
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (!a.startsWith("--")) continue;
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
            args[key] = true;
        } else {
            args[key] = next;
            i++;
        }
    }
    return args;
}

function die(msg) {
    console.error(`\n  error: ${msg}\n`);
    process.exit(1);
}

const args = parseArgs(process.argv.slice(2));

if (args.help || args.h) {
    console.log(fs.readFileSync(__filename, "utf8").split("\n").filter((l) => l.startsWith("//")).join("\n"));
    process.exit(0);
}

const project = String(args.project || "").trim();
const host = String(args.host || "").trim().toLowerCase();
const parents = String(args.parents || "garv,garv767")
    .split(",")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
const owner = String(args.owner || "Garv767").trim();
const email = String(args.email || "garvrahut@gmail.com").trim();
const outDir = path.resolve(repoRoot, String(args.out || "domains"));
const dryRun = Boolean(args["dry-run"]);

// --- Validate the project label against is-a.dev filename rules ---
if (!project) die("--project is required (e.g. --project my-app)");
if (!["vercel", "netlify"].includes(host)) die("--host must be 'vercel' or 'netlify'");

// lowercase letters/digits/dashes/underscores, no consecutive dashes, not leading/trailing dash
if (!/^[a-z0-9_-]+$/.test(project)) {
    die(`invalid project label "${project}": only lowercase a-z, 0-9, '-' and '_' are allowed`);
}
if (project !== project.toLowerCase()) die("project label must be all lowercase");
if (/--/.test(project)) die("project label must not contain consecutive dashes");
if (project.startsWith("-") || project.endsWith("-")) die("project label must not start or end with a dash");
if (project.startsWith("_")) die("project label must not start with an underscore");

// reserved-name check
const reservedPath = path.join(repoRoot, "util", "reserved.json");
if (fs.existsSync(reservedPath)) {
    const reserved = JSON.parse(fs.readFileSync(reservedPath, "utf8"));
    const reservedSet = new Set(
        (Array.isArray(reserved) ? reserved : []).map((r) =>
            String(typeof r === "string" ? r : r.subdomain || r.name || "").toLowerCase()
        )
    );
    if (reservedSet.has(project.toLowerCase())) {
        die(`project label "${project}" is reserved (see util/reserved.json)`);
    }
}

// --- Determine CNAME target ---
function normalizeCname(v) {
    return String(v)
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "")
        .replace(/\.$/, ""); // strip trailing dot
}

let cname;
if (args.cname) {
    // Explicit target, e.g. the project-specific host Vercel shows during
    // domain verification (xxxx.vercel-dns-0NN.com).
    cname = normalizeCname(args.cname);
} else if (host === "vercel") {
    cname = "cname.vercel-dns.com";
} else {
    const site = normalizeCname(args["netlify-site"] || `${project}.netlify.app`);
    cname = site.endsWith(".netlify.app") ? site : `${site}.netlify.app`;
}

// --- Parse Vercel verification tokens (optional) ---
// --vercel-verify accepts either a single token (same for all parents) or
// comma-separated "parent=token" pairs, e.g. "garv=abc,garv767=def".
const verifyTokens = {};
if (args["vercel-verify"] && args["vercel-verify"] !== true) {
    const raw = String(args["vercel-verify"]).trim();
    if (raw.includes("=")) {
        for (const pair of raw.split(",")) {
            const [k, v] = pair.split("=").map((s) => s.trim());
            if (k && v) verifyTokens[k.toLowerCase()] = v;
        }
    } else {
        for (const p of parents) verifyTokens[p] = raw;
    }
}

const deploymentUrl = host === "vercel" ? `https://${project}.vercel.app` : `https://${cname}`;
const previewUrl = String(args.preview || deploymentUrl);
const purpose = String(
    args.purpose ||
        "A personal software-development project I built and host myself; this subdomain points it at my is-a.dev domain."
);

// --- Build the files ---
const files = [];
for (const parent of parents) {
    const fqdnLabel = `${project}.${parent}`;
    files.push({
        name: `${fqdnLabel}.json`,
        data: {
            owner: { username: owner, email },
            records: { CNAME: cname },
        },
    });

    if (host === "vercel" && verifyTokens[parent]) {
        files.push({
            name: `_vercel.${fqdnLabel}.json`,
            data: {
                owner: { username: owner, email },
                records: { TXT: `vc-domain-verify=${fqdnLabel}.is-a.dev,${verifyTokens[parent]}` },
            },
        });
    }
}

// --- Write them ---
if (!dryRun) fs.mkdirSync(outDir, { recursive: true });
const written = [];
for (const f of files) {
    const dest = path.join(outDir, f.name);
    const json = JSON.stringify(f.data, null, 2) + "\n";
    if (dryRun) {
        console.log(`\n--- ${path.relative(repoRoot, dest)} ---\n${json}`);
    } else {
        fs.writeFileSync(dest, json);
        written.push(path.relative(repoRoot, dest).split(path.sep).join("/"));
    }
}

// --- Print the PR body + next steps ---
const fqdns = parents.map((p) => `${project}.${p}.is-a.dev`);
const checklist = [
    "- [x] <!-- TOS --> I **agree** to the [Terms of Service](https://is-a.dev/terms).",
    "- [x] <!-- DOMAIN_STRUCTURE --> My file is following the [domain structure](https://docs.is-a.dev/domain-structure/).",
    "- [x] <!-- WEBSITE_REACHABLE --> My website is **reachable** and **completed**.",
    "- [x] <!-- SOFTWARE_RELATED --> My website is **software development** related.",
    "- [x] <!-- NON_COMMERCIAL --> My website is **not for commercial use**.",
    "- [x] <!-- CONTACT_INFO --> I have provided sufficient contact information in the `owner` key.",
    "- [x] <!-- WEBSITE_LINK --> I have provided a link to my website below.",
].join("\n");

const prBody = `# Requirements

${checklist}

# Website Preview

<!-- WEBSITE_PREVIEW_START -->
${previewUrl}
<!-- WEBSITE_PREVIEW_END -->

# Website Purpose

<!-- WEBSITE_PURPOSE_START -->
${purpose}
<!-- WEBSITE_PURPOSE_END -->
`;

const out = [];
out.push("");
out.push(dryRun ? "Dry run — no files written." : "Wrote:");
if (!dryRun) written.forEach((w) => out.push(`  ${w}`));
out.push("");
out.push(`Requesting: ${fqdns.join(", ")}`);
out.push(`CNAME target: ${cname}`);
if (host === "vercel" && !args["vercel-verify"]) {
    out.push("");
    out.push("Note: if Vercel asks you to verify the domain, add verification file(s):");
    parents.forEach((p) =>
        out.push(
            `  domains/_vercel.${project}.${p}.json  ->  records.TXT = "vc-domain-verify=${project}.${p}.is-a.dev,<token>"`
        )
    );
    out.push("  Get <token> from the Vercel dashboard, then re-run with --vercel-verify <token>.");
}
out.push("");
out.push("Before you open a PR, make sure each website above is actually reachable and complete.");
out.push("Then open ONE pull request to is-a-dev/register with this body:");
out.push("");
out.push("----------------------------- PR BODY -----------------------------");
out.push(prBody);
out.push("-------------------------------------------------------------------");

console.log(out.join("\n"));

// Also drop the PR body next to the tool for convenience (unless dry run).
if (!dryRun) {
    const bodyPath = path.join(__dirname, `pr-body.${project}.md`);
    fs.writeFileSync(bodyPath, prBody);
    console.log(`\nPR body also saved to: tools/is-a-dev/pr-body.${project}.md`);
}

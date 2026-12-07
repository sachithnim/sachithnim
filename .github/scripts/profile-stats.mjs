// Builds the cards for the profile README: activity stats and most used languages. Runs in GitHub Actions (see .github/workflows/profile-images.yml)
// with the built-in GITHUB_TOKEN, so it only reads public data. Writes light and dark SVGs to dist/.
import { mkdir, writeFile } from "node:fs/promises";

const USER = process.env.GITHUB_USER;
const TOKEN = process.env.GITHUB_TOKEN;
if (!USER || !TOKEN) throw new Error("GITHUB_USER and GITHUB_TOKEN must be set");

// Markup, build files and generated boilerplate (Flutter runners, Laravel views) aren't languages I write
const IGNORED_LANGUAGES = new Set([
    "HTML", "CSS", "SCSS", "Blade", "CMake", "Dockerfile", "Shell", "Batchfile", "Makefile",
    "Swift", "Objective-C", "Ruby", "Hack", "C++", "Procfile",
]);
const TOP_LANGUAGES = 6;

async function graphql(query, variables) {
    const response = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-stats" },
        body: JSON.stringify({ query, variables }),
    });
    const json = await response.json();
    if (!response.ok || json.errors) throw new Error(`GitHub API error: ${JSON.stringify(json.errors ?? json)}`);
    return json.data;
}

const { user } = await graphql(`query ($login: String!) {
  user(login: $login) {
    createdAt
    pullRequests { totalCount }
    publicRepos: repositories(ownerAffiliations: OWNER, privacy: PUBLIC) { totalCount }
    repositories(ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false, first: 100) {
      nodes {
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`, { login: USER });

// --- Activity, all time ---
// GitHub returns contributions at most a year at a time, so ask for each calendar year since the account was made
const joinedYear = new Date(user.createdAt).getUTCFullYear();
const thisYear = new Date().getUTCFullYear();
const years = [];
for (let year = joinedYear; year <= thisYear; year++) years.push(year);
const yearFields = years
    .map((year) => `y${year}: contributionsCollection(from: "${year}-01-01T00:00:00Z", to: "${year}-12-31T23:59:59Z") {
      totalCommitContributions
      contributionCalendar { totalContributions weeks { contributionDays { date contributionCount } } }
    }`)
    .join("\n    ");
const history = (await graphql(`query ($login: String!) { user(login: $login) { ${yearFields} } }`, { login: USER })).user;

const today = new Date().toISOString().slice(0, 10);
let totalContributions = 0;
let commits = 0;
const days = [];
for (const year of years) {
    const collection = history[`y${year}`];
    totalContributions += collection.contributionCalendar.totalContributions;
    commits += collection.totalCommitContributions;
    for (const week of collection.contributionCalendar.weeks) {
        for (const day of week.contributionDays) if (day.date <= today) days.push(day);
    }
}
days.sort((a, b) => a.date.localeCompare(b.date));

let longest = 0;
let run = 0;
for (const day of days) {
    run = day.contributionCount > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
}
// Today still counts as part of the streak until it's over, so start from yesterday if today is empty
let current = 0;
let i = days.length - 1;
if (days[i]?.contributionCount === 0) i--;
for (; i >= 0 && days[i].contributionCount > 0; i--) current++;

const stats = [
    { label: "Total contributions", value: totalContributions },
    { label: "Current streak", value: current, unit: current === 1 ? "day" : "days" },
    { label: "Longest streak", value: longest, unit: longest === 1 ? "day" : "days" },
    { label: "Public commits", value: commits },
    { label: "Pull requests", value: user.pullRequests.totalCount },
    { label: "Public repos", value: user.publicRepos.totalCount },
];
const activityTitle = `GitHub activity · since ${joinedYear}`;

// --- Languages ---
const sizes = new Map();
for (const repo of user.repositories.nodes) {
    for (const { size, node } of repo.languages.edges) {
        if (IGNORED_LANGUAGES.has(node.name)) continue;
        const entry = sizes.get(node.name) ?? { name: node.name, color: node.color ?? "#8b949e", size: 0 };
        entry.size += size;
        sizes.set(node.name, entry);
    }
}
const ranked = [...sizes.values()].sort((a, b) => b.size - a.size).slice(0, TOP_LANGUAGES);
const rankedTotal = ranked.reduce((sum, lang) => sum + lang.size, 0);
const languages = ranked.map((lang) => ({ ...lang, percent: (lang.size / rankedTotal) * 100 }));

// --- SVG ---
const themes = {
    light: { bg: "#ffffff", border: "#d0d7de", title: "#1f2328", text: "#59636e", value: "#0e75b6", track: "#eff2f5" },
    dark: { bg: "#0d1117", border: "#30363d", title: "#f0f6fc", text: "#9198a1", value: "#58a6ff", track: "#21262d" },
};
const WIDTH = 440;
const HEIGHT = 210;
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const escape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const number = (n) => n.toLocaleString("en-US");

// Rows fade in one after another when the card first shows; reduced-motion viewers see them straight away
const FADE_CSS = `
    .row { animation: fadeIn 0.5s ease-out both; }
    @keyframes fadeIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .row { animation: none; } }`;
const delay = (index) => `style="animation-delay: ${(0.15 + index * 0.15).toFixed(2)}s"`;

function card(theme, title, body, description) {
    const t = themes[theme];
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title desc">
  <title id="title">${escape(title)}</title>
  <desc id="desc">${escape(description)}</desc>
  <style>
    text { font-family: ${FONT}; }
    .title { font-size: 15px; font-weight: 600; fill: ${t.title}; }
    .label { font-size: 12px; fill: ${t.text}; }
    .value { font-size: 22px; font-weight: 600; fill: ${t.value}; }
    .unit { font-size: 12px; font-weight: 400; fill: ${t.text}; }
    .lang { font-size: 12px; fill: ${t.title}; }
    .muted { font-size: 12px; fill: ${t.text}; }
${FADE_CSS}
  </style>
  <rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${HEIGHT - 1}" rx="8" fill="${t.bg}" stroke="${t.border}" />
  <text x="24" y="36" class="title">${escape(title)}</text>
${body(t)}
</svg>
`;
}

function statsBody() {
    return stats
        .map((stat, index) => {
            const x = 24 + (index % 3) * 136;
            const y = 88 + Math.floor(index / 3) * 72;
            const unit = stat.unit ? `<tspan class="unit">&#160;${stat.unit}</tspan>` : "";
            return `  <g class="row" ${delay(index)}>
    <text x="${x}" y="${y}" class="value">${number(stat.value)}${unit}</text>
    <text x="${x}" y="${y + 20}" class="label">${escape(stat.label)}</text>
  </g>`;
        })
        .join("\n");
}

function languagesBody(t) {
    const barX = 24;
    const barY = 58;
    const barWidth = WIDTH - 48;
    let offset = 0;
    const segments = languages
        .map((lang) => {
            const width = (lang.percent / 100) * barWidth;
            const rect = `<rect x="${(barX + offset).toFixed(2)}" y="${barY}" width="${width.toFixed(2)}" height="10" fill="${lang.color}" />`;
            offset += width;
            return rect;
        })
        .join("");
    const legend = languages
        .map((lang, index) => {
            const x = 24 + (index % 2) * 200;
            const y = 104 + Math.floor(index / 2) * 34;
            return `  <g class="row" ${delay(index)}>
    <circle cx="${x + 5}" cy="${y - 4}" r="5" fill="${lang.color}" />
    <text x="${x + 18}" y="${y}" class="lang">${escape(lang.name)}</text>
    <text x="${x + 180}" y="${y}" class="muted" text-anchor="end">${lang.percent.toFixed(1)}%</text>
  </g>`;
        })
        .join("\n");
    return `  <clipPath id="bar"><rect x="${barX}" y="${barY}" width="${barWidth}" height="10" rx="5" /></clipPath>
  <rect x="${barX}" y="${barY}" width="${barWidth}" height="10" rx="5" fill="${t.track}" />
  <g clip-path="url(#bar)">${segments}</g>
${legend}`;
}

const descriptions = {
    stats: stats.map((s) => `${s.label}: ${number(s.value)}${s.unit ? ` ${s.unit}` : ""}`).join(", "),
    languages: languages.map((l) => `${l.name} ${l.percent.toFixed(1)}%`).join(", "),
};

await mkdir("dist", { recursive: true });
for (const theme of Object.keys(themes)) {
    await writeFile(`dist/stats-${theme}.svg`, card(theme, activityTitle, statsBody, descriptions.stats));
    await writeFile(`dist/languages-${theme}.svg`, card(theme, "Most used languages · public repos", languagesBody, descriptions.languages));
}
for (const text of Object.values(descriptions)) console.log(text);

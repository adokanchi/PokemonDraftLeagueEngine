// Regenerates docs/showdown-custom-rules.md from the pinned Showdown source: npx tsx scripts/tools/custom-rules-doc.ts
import { writeFileSync } from 'node:fs';
// Loaded at run time: Showdown's data files don't type-check on their own.
const load = async (path: string) => import(new URL(`../../vendor/pokemon-showdown/${path}`, import.meta.url).href) as Promise<Record<string, any>>;
const { Rulesets } = await load('data/rulesets.ts');
const { Rulesets: Champ } = await load('data/mods/champions/rulesets.ts');
const { Tags } = await load('data/tags.ts');
const clean = (s: string) => (s ?? '').replace(/&eacute;/g, 'é').replace(/\.$/, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
const row = ([id, r]: [string, any]) => `| ${r.name ?? id} | \`${id}\` | ${r.hasValue ? (r.hasValue === true ? 'text' : r.hasValue) : ''} | ${clean(r.desc)} |`;
const table = (rs: Record<string, any>, type: string) => ['| Rule | ID | Value | What it does |', '|---|---|---|---|', ...Object.entries(rs).filter(([, r]) => r.effectType === type).sort((a, b) => (a[1].name ?? a[0]).localeCompare(b[1].name ?? b[0])).map(row)].join('\n');
const champRow = ([id, r]: [string, any]) => {
	const base = (Rulesets as Record<string, any>)[id] ?? {};
	const rs = r.ruleset ? 'Champions version: ' + r.ruleset.join(', ') : '';
	return '| ' + (r.name ?? base.name ?? id) + ' | `' + id + '` | | ' + [clean(r.desc ?? base.desc), rs].filter(Boolean).join('. ') + ' |';
};
const champ = Object.entries(Champ as Record<string, any>);
const tags = Object.entries(Tags as Record<string, any>).map(([id, t]) => `| ${t.name} | \`${id}\` | ${clean(t.desc ?? '')} |`).join('\n');
const md = `# Showdown custom rules (pinned Showdown version)

Generated from \`vendor/pokemon-showdown\`: \`data/rulesets.ts\` (${Object.keys(Rulesets).length} rules), \`data/mods/champions/rulesets.ts\` (${champ.length}), \`data/tags.ts\` (${Object.keys(Tags).length} tags), and the rule syntax in \`sim/dex-formats.ts\` (\`validateRule\`).

## How custom rules are written

Challenge or tournament: \`format@@@rule1, rule2, ...\`, e.g. \`gen9championsvgc2026regmc@@@+Past, !Obtainable Moves, bestof=3\`. The battle log announces them in a \`|raw|\` box ("N custom rules: ...").

| Form | Meaning | Example |
|---|---|---|
| \`Rule Name\` | add a rule | \`Sleep Clause Mod\` |
| \`Rule Name=value\` | add a rule with a value | \`bestof=3\`, \`Adjust Level=50\`, \`Picked Team Size=4\` |
| \`!Rule Name\` | remove a rule the format has | \`!Obtainable Moves\`, \`!Species Clause\` |
| \`!!Rule Name=value\` | replace a rule's value | \`!!Item Clause=2\` |
| \`^Rule\` / \`^!Rule\` | add / remove a rule only at the top level (not inherited by sub-rules) | |
| \`-Thing\` | ban a Pokémon, move, item, ability, nature or tag | \`-Incineroar\`, \`-Fake Out\`, \`-Mega\` |
| \`+Thing\` | unban one | \`+Past\` (Pokémon from past games), \`+Garchomp-Mega\` |
| \`*Thing\` | restrict (for rules that count "restricted" Pokémon) | \`*Restricted Legendary\` |
| \`-A + B\` | ban the combination on one Pokémon | \`-Kingambit + Swords Dance\` |
| \`-A ++ B\` | ban the combination on one team | \`-Tornadus ++ Thundurus\` |
| \`-A ++ B > N\` | allow at most N of them on a team | \`-Restricted Legendary > 1\` |
| \`+A > N\` / \`-A > N\` | numeric limits on a thing | |
| a format's name | include that format's rules | |

## Team rules (checked by the team validator)

${table(Rulesets as Record<string, any>, 'ValidatorRule')}

## Battle rules (change how the battle plays)

${table(Rulesets as Record<string, any>, 'Rule')}

## Champions mod rules (used by the Champions formats)

| Rule | ID | Value | What it does |
|---|---|---|---|
${champ.map(champRow).join('\n')}

## Tags (for \`+Tag\` / \`-Tag\` bans)

| Tag | ID | What it covers |
|---|---|---|
${tags}
`;
writeFileSync(new URL('../../docs/showdown-custom-rules.md', import.meta.url), md);
console.log(md.split('\n').length, 'lines; champions rules:', champ.map(([id, r]) => r.name ?? id).join(', '));

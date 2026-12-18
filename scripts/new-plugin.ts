/**
 * Creates the skeleton of a new plugin.
 *
 * Usage: bun run new-plugin <PluginName> ["Short description"]
 * Example: bun run new-plugin BetterTimestamps "Show full dates on messages"
 *
 * The plugin is created in src/teams-plugins/<pluginName>/index.ts and is
 * picked up automatically by the registry on the next build.
 */
import fs from "fs";
import path from "path";
import { spawnSync } from "child_process";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.resolve(__dirname, "../src/teams-plugins");

function fail(message: string): never {
  console.error(`✗ ${message}`);
  process.exit(1);
}

const [name, description = "TODO: describe what this plugin does."] =
  process.argv.slice(2);

if (!name) {
  fail('Usage: bun run new-plugin <PluginName> ["Short description"]');
}

if (!/^[A-Z][A-Za-z0-9]*$/.test(name)) {
  fail(`"${name}" is not a valid plugin name: use PascalCase, e.g. MyPlugin`);
}

const folderName = name[0].toLowerCase() + name.slice(1);
const folder = path.join(PLUGIN_DIR, folderName);

if (fs.existsSync(folder)) {
  fail(`src/teams-plugins/${folderName} already exists`);
}

// Plugin names are storage keys and $self references: they must be unique
for (const entry of fs.readdirSync(PLUGIN_DIR, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  for (const file of ["index.ts", "index.tsx"]) {
    const filePath = path.join(PLUGIN_DIR, entry.name, file);
    if (
      fs.existsSync(filePath) &&
      fs.readFileSync(filePath, "utf-8").includes(`name: "${name}"`)
    ) {
      fail(`A plugin named "${name}" already exists in ${entry.name}`);
    }
  }
}

const gitUser = spawnSync("git", ["config", "user.name"], {
  encoding: "utf-8",
}).stdout?.trim();
const authorName = gitUser || "Your name";

const template = `import { definePlugin } from "../../interface";
import { OptionType } from "../../types/types";

// Tip: add yourself to src/data/devs.ts and use \`author: Devs.YourName\`
export default definePlugin({
  name: ${JSON.stringify(name)},
  description: ${JSON.stringify(description)},
  author: { name: ${JSON.stringify(authorName)} },

  // Shown in the plugin's settings modal, values are in this.settings
  settingsDef: {
    exampleSetting: {
      type: OptionType.BOOLEAN,
      description: "An example setting",
      default: true,
    },
  },

  // Patches rewrite Teams' webpack modules before they run.
  // \`find\` selects the module (keep it specific to a single module),
  // \`match\`/\`replace\` edit its code. $self refers to this plugin.
  patches: [
    // {
    //   find: "a string only present in the module you want",
    //   replacement: {
    //     match: /someCode\\((\\w+)\\)/,
    //     replace: "someCode($self.transform($1))",
    //   },
    // },
  ],

  // Runs once when the page is loaded
  mainEntry() {
    console.log(\`[\${this.name}] loaded\`, this.settings);
  },
});
`;

fs.mkdirSync(folder);
fs.writeFileSync(path.join(folder, "index.ts"), template, "utf-8");

console.log(`✓ Created src/teams-plugins/${folderName}/index.ts`);
console.log("  Run `bun run watch` (or `bun run build`) to load it.");

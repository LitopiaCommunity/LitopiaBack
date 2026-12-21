import { readdirSync, readFileSync, statSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';

/**
 * discord.js 14.3 takes functions from its @discordjs/* dependencies by name. A lockfile update
 * that stays inside its semver ranges once brought a @discordjs/builders without
 * `isJSONEncodable`: the bot crashed while registering its commands, and the API with it.
 * This test reads every `const { … } = require('@discordjs/…')` of the installed discord.js and
 * checks that the installed dependency still exports each name.
 */
const discordJsPackage = require.resolve('discord.js/package.json');
const discordJsSources = join(dirname(discordJsPackage), 'src');
/** Resolves a dependency the way discord.js does: its own copy first, then the shared one. */
const requireFromDiscordJs = createRequire(discordJsPackage);

function javascriptFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((entry) => {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      return javascriptFiles(path);
    }
    return path.endsWith('.js') ? [path] : [];
  });
}

function expectedExports(): Map<string, Set<string>> {
  const expected = new Map<string, Set<string>>();
  const destructuredRequire =
    /const\s*\{([^}]*)\}\s*=\s*require\('(@discordjs\/[a-z-]+)'\)/g;
  for (const file of javascriptFiles(discordJsSources)) {
    const source = readFileSync(file, 'utf8');
    for (const [, names, dependency] of source.matchAll(destructuredRequire)) {
      const wanted = expected.get(dependency) ?? new Set<string>();
      for (const name of names.split(',')) {
        const exportedName = name.split(':')[0].trim();
        if (exportedName) {
          wanted.add(exportedName);
        }
      }
      expected.set(dependency, wanted);
    }
  }
  return expected;
}

describe('discord.js and its @discordjs dependencies', () => {
  const expected = expectedExports();

  it('finds what discord.js requires', () => {
    expect(expected.get('@discordjs/builders')).toContain('isJSONEncodable');
  });

  it.each([...expected.keys()])('%s exports what discord.js uses', (name) => {
    const dependency = requireFromDiscordJs(name);
    const missing = [...expected.get(name)].filter(
      (exportedName) => dependency[exportedName] === undefined,
    );
    expect(missing).toEqual([]);
  });

  it('turns a command into the payload sent to Discord', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { ApplicationCommandManager } = require('discord.js');
    const payload = ApplicationCommandManager.transformCommand({
      name: 'vote',
      description: 'Vote for a candidate',
    });
    expect(payload).toMatchObject({ name: 'vote' });
  });
});

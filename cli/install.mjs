// Installs /no-lazy and /nolazy for Claude Code, Codex and OpenCode, per user or per project.
// One plan describes every file, managed text block and hook entry, so install, uninstall
// and doctor always agree on what belongs to no-lazy.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const source = relative => fs.readFileSync(path.join(root, relative), 'utf8')
const AGENTS = ['claude', 'codex', 'opencode']
const NAMES = { claude: 'Claude Code', codex: 'Codex', opencode: 'OpenCode' }
const BEGIN = '<!-- no-lazy:begin -->'
const END = '<!-- no-lazy:end -->'
const HOOK = 'no-lazy t3-hook'
// Versions before managed blocks appended this text to AGENTS.md as is.
export const LEGACY_INSTRUCTIONS = `## T3 Code no-lazy command

When a user message starts with \`/no-lazy\` as its first word in a T3 Code Codex thread, work in the current thread. Use the project root as the working directory for all no-lazy calls. If the prompt hook has already handled this command, follow its feedback.

Otherwise, for an empty argument or \`status\`, run \`no-lazy t3 status\` and report the state. For \`off\`, run \`no-lazy t3 off\`. For a task, run \`no-lazy t3 start TASK\` with the complete task as a safely quoted literal argument. Perform the task and verify the result. Before sending the final answer, pipe its exact text into \`no-lazy t3 stop\` using a quoted heredoc. Include one line per criterion as \`VERIFIED 1: <check and observed result>\`, or \`USER_BLOCKED: <input only the user can provide and why>\`. If the gate returns block, carry out its reason and check the revised answer. On allow, report the actual outcome.`

function read(file) {
  try { return fs.readFileSync(file, 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return null; throw error }
}
function write(file, content) {
  // Write through a symbolic link (a dotfiles AGENTS.md, say) and keep the file's permissions.
  let target = file, mode = 0o644
  try { target = fs.realpathSync(file); mode = fs.statSync(target).mode & 0o7777 }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = target + '.' + randomUUID()
  try {
    fs.writeFileSync(temporary, content, { flag: 'wx', mode })
    fs.chmodSync(temporary, mode)
    fs.renameSync(temporary, target)
  } finally { fs.rmSync(temporary, { force: true }) }
}
const doubleQuote = text => '"' + text.replace(/(["\\$`])/g, '\\$1') + '"'
const yamlQuote = text => "'" + text.replaceAll("'", "''") + "'"
const pretty = file => file.startsWith(os.homedir() + path.sep) ? '~' + file.slice(os.homedir().length) : file

function claudeSkill(hook, alias) {
  let text = source('skills/claude/SKILL.md')
  if (alias) text = text.replace('name: no-lazy', 'name: nolazy').replaceAll('/no-lazy', '/nolazy')
    .replaceAll('${CLAUDE_SKILL_DIR}/core/', '${CLAUDE_SKILL_DIR}/../no-lazy/core/')
  return text.replace('__STOP_HOOK__', () => yamlQuote(hook))
}
function codexSkill(alias) {
  const text = source('skills/codex/SKILL.md')
  return alias ? text.replace('name: no-lazy', 'name: nolazy') : text
}

function locations(scope, project) {
  const home = os.homedir(), env = process.env
  const user = scope === 'user'
  const claude = user ? env.CLAUDE_CONFIG_DIR || path.join(home, '.claude') : path.join(project, '.claude')
  const opencode = env.OPENCODE_CONFIG_DIR || path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode')
  return {
    claudeHome: claude,
    claudeSkills: path.join(claude, 'skills'),
    agentSkills: path.join(user ? home : project, '.agents', 'skills'),
    codexHome: user ? env.CODEX_HOME || path.join(home, '.codex') : project,
    plugin: user ? path.join(opencode, 'plugins', 'no-lazy') : path.join(project, '.opencode', 'plugins', 'no-lazy'),
    detect: {
      claude: [env.CLAUDE_CONFIG_DIR || path.join(home, '.claude')], codex: [env.CODEX_HOME || path.join(home, '.codex'), path.join(home, '.agents')],
      opencode: [opencode],
    },
  }
}

// Everything no-lazy owns for one agent: files, a managed AGENTS.md block, Codex hook entries,
// and files from older versions to migrate away.
function plan(scope, project) {
  const at = locations(scope, project)
  const gate = source('core/gate.mjs')
  const skill = path.join(at.claudeSkills, 'no-lazy')
  // Claude doesn't substitute variables in hook commands, so a user skill names its script
  // directly. A project skill uses the hook environment, so the checkout stays portable.
  const hook = scope === 'user' ? 'node ' + doubleQuote(path.join(skill, 'hooks', 'stop.mjs').split(path.sep).join('/'))
    : 'node "$CLAUDE_PROJECT_DIR/.claude/skills/no-lazy/hooks/stop.mjs"'
  return {
    claude: {
      owns: [skill, path.join(at.claudeSkills, 'nolazy')].map(dir => ({ dir, marker: 'SKILL.md' })),
      files: [
        [path.join(skill, 'SKILL.md'), claudeSkill(hook, false)],
        [path.join(skill, 'core', 'gate.mjs'), gate],
        [path.join(skill, 'hooks', 'stop.mjs'), source('claude-code/hooks/stop.mjs')],
        [path.join(at.claudeSkills, 'nolazy', 'SKILL.md'), claudeSkill(hook, true)],
      ],
      legacy: [[path.join(at.claudeHome, 'commands', 'no-lazy.md'), legacyCommand]],
    },
    codex: {
      owns: [path.join(at.agentSkills, 'no-lazy'), path.join(at.agentSkills, 'nolazy')].map(dir => ({ dir, marker: 'SKILL.md' })),
      files: [
        [path.join(at.agentSkills, 'no-lazy', 'SKILL.md'), codexSkill(false)],
        [path.join(at.agentSkills, 'nolazy', 'SKILL.md'), codexSkill(true)],
      ],
      block: [path.join(at.codexHome, 'AGENTS.md'), toLf(source('t3/instructions.md')).trim()],
      hooks: scope === 'project' ? path.join(project, '.codex', 'hooks.json') : null,
      legacy: [],
    },
    opencode: {
      owns: [{ dir: at.plugin, marker: 'index.ts' }],
      files: [[path.join(at.plugin, 'index.ts'), source('opencode/index.ts')], [path.join(at.plugin, 'gate.mjs'), gate]],
      legacy: [],
    },
    detect: at.detect,
    // Agent config folders that a user install never removes when they become empty.
    roots: scope === 'user' ? [at.claudeHome, at.codexHome, path.dirname(path.dirname(at.plugin))] : [],
  }
}

/* ---------- AGENTS.md block ---------- */
// The block runs from a line that is exactly BEGIN to the next line that is exactly END. A marker
// quoted inside a sentence is not on a line of its own, so it is ignored. A missing or repeated
// marker is left for the user to sort out rather than guessed at, since a guess could delete their text.
// Text is handled with \n line breaks; a file that uses \r\n keeps them.
const toLf = text => text.replaceAll('\r\n', '\n')
function blockText(content) { return BEGIN + '\n' + content + '\n' + END }
function findBlock(text, file) {
  const lines = text.split('\n')
  const begins = lines.flatMap((line, i) => line === BEGIN ? [i] : [])
  const ends = lines.flatMap((line, i) => line === END ? [i] : [])
  if (!begins.length && !ends.length) return null
  if (begins.length !== 1 || ends.length !== 1 || ends[0] < begins[0])
    throw Error(pretty(file) + ' has unmatched no-lazy markers. Remove the leftover ' + BEGIN + ' or ' + END + ' line by hand, then run this again.')
  return { first: begins[0], last: ends[0], lines }
}
function withoutLegacy(text) {
  for (const legacy of ['\n\n' + LEGACY_INSTRUCTIONS + '\n', LEGACY_INSTRUCTIONS + '\n', LEGACY_INSTRUCTIONS])
    if (text.includes(legacy)) return text.replace(legacy, '')
  return text
}
function withoutBlock(text, file) {
  text = withoutLegacy(text)
  const block = findBlock(text, file)
  if (!block) return text
  const before = block.lines.slice(0, block.first), after = block.lines.slice(block.last + 1)
  // At the end of the file, drop the blank lines that separated the block. Between paragraphs, keep one.
  if (after.every(line => !line.trim())) {
    while (before.length && !before.at(-1).trim()) before.pop()
    return before.length ? before.join('\n') + '\n' : ''
  }
  if (!before.length || !before.at(-1).trim()) while (!after[0].trim()) after.shift()
  return [...before, ...after].join('\n')
}
function upsertBlock(file, content) {
  const current = read(file) ?? ''
  const crlf = current.includes('\r\n')
  let text = withoutLegacy(toLf(current))
  const block = findBlock(text, file)
  if (block) {
    block.lines.splice(block.first, block.last - block.first + 1, ...blockText(content).split('\n'))
    text = block.lines.join('\n')
  } else {
    text += (!text ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n') + blockText(content) + '\n'
  }
  const next = crlf ? text.replaceAll('\n', '\r\n') : text
  if (next === current) return false
  write(file, next)
  return true
}
function removeBlock(file) {
  const current = read(file)
  if (current === null) return false
  const crlf = current.includes('\r\n')
  let next = withoutBlock(toLf(current), file)
  if (crlf) next = next.replaceAll('\n', '\r\n')
  if (next === current) return false
  // A file that held only the block is removed, unless it is a link the user set up.
  if (next.trim() || fs.lstatSync(file).isSymbolicLink()) write(file, next)
  else fs.rmSync(file)
  return true
}
function hasBlock(file, content) {
  const text = toLf(read(file) ?? '')
  const block = findBlock(text, file)
  return !!block && block.lines.slice(block.first, block.last + 1).join('\n') === blockText(content)
}

/* ---------- project Codex hooks ---------- */
function readHooks(file) {
  const text = read(file)
  if (text === null) return null
  let config
  try { config = JSON.parse(text) } catch {}
  const object = value => value && typeof value === 'object' && !Array.isArray(value)
  const handler = value => object(value) && typeof value.type === 'string' &&
    (value.type !== 'command' || typeof value.command === 'string')
  const group = value => object(value) && Array.isArray(value.hooks) && value.hooks.every(handler)
  const groups = value => Array.isArray(value) && value.every(group)
  if (!object(config) || (config.hooks !== undefined && (!object(config.hooks) || !Object.values(config.hooks).every(groups))))
    throw Error(pretty(file) + ' is not a hooks file no-lazy can edit (expected arrays of hook groups and handlers). Fix it, then run this again.')
  return config
}
const ours = handler => handler?.type === 'command' && handler.command === HOOK
function editHooks(file, add) {
  const config = readHooks(file)
  if (config === null && !add) return false
  const next = config ?? {}
  next.hooks ??= {}
  let changed = false
  for (const name of ['UserPromptSubmit', 'Stop']) {
    if (add) {
      const groups = next.hooks[name] ??= []
      if (!groups.some(group => group?.hooks?.some(ours))) { groups.push({ hooks: [{ type: 'command', command: HOOK }] }); changed = true }
      continue
    }
    const groups = next.hooks[name]
    if (!groups) continue
    // Only groups that held a no-lazy hook are touched; the user's own groups stay as they are.
    const emptied = new Set()
    for (const group of groups) {
      if (!Array.isArray(group?.hooks) || !group.hooks.some(ours)) continue
      group.hooks = group.hooks.filter(handler => !ours(handler))
      changed = true
      if (!group.hooks.length) emptied.add(group)
    }
    if (!emptied.size) continue
    next.hooks[name] = groups.filter(group => !emptied.has(group))
    if (!next.hooks[name].length) delete next.hooks[name]
  }
  if (!changed) return false
  if (!add && !Object.keys(next.hooks).length) delete next.hooks
  if (!add && !Object.keys(next).length) fs.rmSync(file)
  else write(file, JSON.stringify(next, null, 2) + '\n')
  return true
}
const hasHooks = file => ['UserPromptSubmit', 'Stop'].every(name => readHooks(file)?.hooks?.[name]?.some(group => group?.hooks?.some(ours)))

/* ---------- operations ---------- */
const isDirectory = directory => { try { return fs.lstatSync(directory).isDirectory() } catch { return false } }
const hash = text => createHash('sha256').update(toLf(text)).digest('hex')
// Recognize complete shipped files, never a phrase that might occur in someone's own code.
const previous = {
  'gate.mjs': 'fa2aacb140991525256a62686c2b2ea9dd203374fc12da55ddd5ae7dec3bd89a',
  'plugin.json': 'c011686335ce509bb5de03dc3f1fe818b1955f72a936f8a72ab7453f4fc30f9b',
}
function legacyCommand(text) {
  // install-command substituted a shell-quoted absolute path in the distributed template.
  const template = toLf(text).replace(/node '[^\n]+?\/core\/gate\.mjs' --session /, () => 'node "${CLAUDE_PLUGIN_ROOT}/core/gate.mjs" --session ')
  return template === toLf(source('claude-code/commands/no-lazy.md')) ||
    ['0624bfbb59e4ab9ca30a4373968698302e29b32f346d1ad5e2b617028e66ab78',
     '15c99cf8b63019cba316832b90613761d98f3d86dd9f99e67bc4f26189683bdd'].includes(hash(template))
}
function stat(file) {
  return fs.lstatSync(file, { throwIfNoEntry: false })
}
// Reject links and unexpected file types at every level below the managed directory.
function conflict(dir, [file, expected]) {
  let parent = dir
  for (const segment of path.relative(dir, file).split(path.sep).slice(0, -1)) {
    parent = path.join(parent, segment)
    const entry = stat(parent)
    if (entry && !entry.isDirectory()) return pretty(parent) + ' is not a regular directory'
  }
  const entry = stat(file)
  if (!entry) return null
  if (!entry.isFile()) return pretty(file) + ' is not a regular file'
  const text = read(file)
  return toLf(text) === toLf(expected) || hash(text) === previous[path.basename(file)]
    ? null : pretty(file) + ' has local changes or belongs to another installation'
}
function preflight(item) {
  if (item.block) findBlock(toLf(read(item.block[0]) ?? ''), item.block[0])
  if (item.hooks) readHooks(item.hooks)
  const problems = [], keep = new Set()
  for (const { dir, marker } of item.owns) {
    const entry = stat(dir)
    if (!entry || (entry.isDirectory() && !fs.readdirSync(dir).length)) continue
    const files = item.files.filter(([file]) => file.startsWith(dir + path.sep))
    const main = files.find(([file]) => file === path.join(dir, marker))
    // Without a known main file, none of the directory's contents can be attributed to us.
    if (!entry.isDirectory() || conflict(dir, main) || !stat(main[0])) {
      problems.push(pretty(dir) + ' has no unchanged no-lazy marker or is a link')
      for (const [file] of files) keep.add(file)
      continue
    }
    for (const pair of files) {
      const problem = conflict(dir, pair)
      if (problem) { problems.push(problem); keep.add(pair[0]) }
    }
  }
  return { problems, keep }
}
function requireSafe(problems) {
  if (problems.length) throw Error('Nothing was changed:\n  ' + problems.join('\n  ') + '\nMove the conflicting files aside, then retry.')
}
function bundlePlan(dir) {
  const marker = path.join('.claude-plugin', 'plugin.json')
  const files = [marker, 'hooks/hooks.json', 'hooks/stop.mjs', 'commands/no-lazy.md', 'commands/nolazy.md']
    .map(file => [path.join(dir, file), source('claude-code/' + file)])
  files.push([path.join(dir, 'core/gate.mjs'), source('core/gate.mjs')])
  return { owns: [{ dir, marker }], files, legacy: [] }
}
export function installBundle(dest) {
  const item = bundlePlan(path.resolve(dest))
  requireSafe(preflight(item).problems)
  installAgent(item)
}
function migrate(item, changes, touched = []) {
  for (const [file, isOurs] of item.legacy) {
    if (!stat(file)?.isFile()) continue
    const text = read(file)
    if (text !== null && isOurs(text)) { fs.rmSync(file); changes.push('removed the previous version at ' + pretty(file)); touched.push(path.dirname(file)) }
  }
}
function installAgent(item) {
  const changes = []
  for (const [file, content] of item.files) if (read(file) !== content) { write(file, content); changes.push(pretty(file)) }
  if (item.block && upsertBlock(...item.block)) changes.push(pretty(item.block[0]))
  if (item.hooks && editHooks(item.hooks, true)) changes.push(pretty(item.hooks))
  migrate(item, changes)
  return changes
}
// In a project, also remove folders such as .claude/skills that removing no-lazy left empty.
function pruneUp(directory, stop, roots = []) {
  // roots are agent config folders (and home) that stay even when they are empty.
  for (; directory.startsWith(stop + path.sep) && !roots.includes(directory); directory = path.dirname(directory)) {
    if (!fs.existsSync(directory)) continue
    if (!isDirectory(directory) || fs.readdirSync(directory).length) break
    fs.rmdirSync(directory)
  }
}
function uninstallAgent(item, project, skipped, roots) {
  const changes = [], touched = []
  for (const [file] of item.files) {
    if (skipped.has(file) || !stat(file)) continue
    fs.rmSync(file); changes.push(pretty(file)); touched.push(path.dirname(file))
  }
  if (item.block && removeBlock(item.block[0])) { changes.push(pretty(item.block[0])); touched.push(path.dirname(item.block[0])) }
  if (item.hooks && editHooks(item.hooks, false)) { changes.push(pretty(item.hooks)); touched.push(path.dirname(item.hooks)) }
  migrate(item, changes, touched)
  // Folders that install created and uninstall emptied (such as ~/.agents/skills) go too.
  for (const directory of touched) pruneUp(directory, project || os.homedir(), roots)
  return changes
}
function checkAgent(item) {
  const problems = []
  for (const [file, content] of item.files) {
    const text = read(file)
    if (text !== content) problems.push(pretty(file) + (text === null ? ' is missing' : ' is out of date'))
  }
  const check = (test, problem) => { try { if (!test()) problems.push(problem) } catch (error) { problems.push(error.message) } }
  if (item.block) check(() => hasBlock(...item.block), pretty(item.block[0]) + ' lacks the current no-lazy instructions')
  if (item.hooks) check(() => hasHooks(item.hooks), pretty(item.hooks) + ' lacks the no-lazy hooks')
  for (const [file, isOurs] of item.legacy) { const text = read(file); if (text !== null && isOurs(text)) problems.push(pretty(file) + ' is a previous version') }
  return problems
}
function onPath(name) {
  // Windows finds a command through PATHEXT, so npm's no-lazy.cmd shim counts as no-lazy.
  const extensions = process.platform === 'win32'
    ? ['', ...(process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : ['']
  return (process.env.PATH || '').split(path.delimiter).some(directory => directory &&
    extensions.some(extension => fs.existsSync(path.join(directory, name + extension))))
}

const USAGE = `Usage:
  no-lazy install [--project] [--agents claude,codex,opencode]   install /no-lazy and /nolazy
  no-lazy uninstall [--project]                                  remove everything no-lazy installed
  no-lazy doctor [--project] [--agents ...]                      check the installation
  (--project works in the current directory instead of your user profile)`

export function main(command, args) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw Error('no-lazy needs Node.js 22 or newer')
  // Older spellings: setup = project install, setup [t3] --global = user install, setup t3 = Codex only.
  if (command === 'setup') {
    command = 'install'
    const global = args.includes('--global')
    const codexOnly = args[0] === 't3' && !global
    args = args.filter(arg => arg !== 't3' && arg !== '--global')
    if (!global) args.push('--project')
    if (codexOnly) args.push('--agents', 'codex')
  }
  const unknown = args.filter((arg, i) => !['--project', '--agents'].includes(arg) && args[i - 1] !== '--agents')
  if (!['install', 'uninstall', 'doctor'].includes(command) || unknown.length) throw Error(USAGE)
  const scope = args.includes('--project') ? 'project' : 'user'
  const all = plan(scope, process.cwd())
  const listed = args.includes('--agents') ? (args[args.indexOf('--agents') + 1] || '').split(',').filter(Boolean) : null
  if (listed?.some(name => !AGENTS.includes(name)) || listed?.length === 0) throw Error('--agents takes a comma-separated list of: ' + AGENTS.join(', '))
  // Uninstall covers every agent. Otherwise use the agents named, or the ones present on this machine.
  // Uninstall always covers every agent, so a --agents list there would be silently ignored. Refuse it instead.
  if (command === 'uninstall' && listed) throw Error('uninstall removes every agent. Drop --agents, or use install --agents to set up only some.')
  const chosen = command === 'uninstall' ? AGENTS : listed ?? AGENTS.filter(name => all.detect[name].some(fs.existsSync) || onPath(name))
  if (!chosen.length) throw Error('Found no Claude Code, Codex or OpenCode setup. Name one with --agents.')

  // Check every agent before changing anything, so a problem never leaves a half-finished install.
  // A folder that isn't no-lazy's stops an install, and an uninstall leaves it in place.
  const checks = Object.fromEntries(chosen.map(name => [name, preflight(all[name])]))
  if (command === 'install') requireSafe(chosen.flatMap(name => checks[name].problems))

  let failed = false
  for (const name of chosen) {
    const item = all[name]
    if (command === 'install') {
      const changes = installAgent(item)
      console.log(`${NAMES[name]}: ${changes.length ? 'installed' : 'already up to date'}`)
      for (const change of changes) console.log('  ' + change)
    } else if (command === 'uninstall') {
      const changes = uninstallAgent(item, scope === 'project' && process.cwd(), checks[name].keep, all.roots)
      if (changes.length) { console.log(`${NAMES[name]}: removed`); for (const change of changes) console.log('  ' + change) }
      for (const problem of checks[name].problems) console.log(`${NAMES[name]}: left alone, ${problem}`)
    } else {
      const problems = checks[name].problems.length ? checks[name].problems : checkAgent(item)
      if (name === 'codex' && !onPath('no-lazy')) problems.push('the no-lazy command is not on PATH, and the Codex skill calls it')
      console.log(`${NAMES[name]}: ${problems.length ? 'needs attention' : 'ok'}`)
      for (const problem of problems) console.log('  ' + problem)
      failed ||= problems.length > 0
    }
  }
  if (command === 'uninstall' && scope === 'user') {
    // The Claude plugin bundle that earlier user installs created.
    const bundle = path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'no-lazy')
    if (isDirectory(bundle)) {
      const item = bundlePlan(path.join(bundle, 'claude-code'))
      const { keep, problems } = preflight(item)
      for (const file of uninstallAgent(item, path.dirname(bundle), keep, [])) console.log('Removed ' + file)
      for (const problem of problems) console.log('Claude bundle: left alone, ' + problem)
    }
  }
  if (command === 'install') console.log('\nType /no-lazy <task> (or /nolazy <task>) in a new session. Check the setup with: no-lazy doctor' + (scope === 'project' ? ' --project' : ''))
  if (failed) { console.log('\nRun no-lazy install' + (scope === 'project' ? ' --project' : '') + ' to fix these.'); process.exitCode = 1 }
}

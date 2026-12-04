/**
 * The User Guide's contents. Each topic is a markdown file in this folder: `<section>/<topic>.md`,
 * whose first "# " line is its title. The order below is the order of the contents list and of the
 * printed guide. A topic file that isn't listed here is not shown (and qa/guide-check.mjs fails).
 * Keep the text in step with the code: see the "User Guide" rule in .claude/skills/build-cycle/SKILL.md.
 */
const files = import.meta.glob('./**/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const imageFiles = import.meta.glob('./img/*.{png,webp,jpg}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

export interface GuideSection {
  id: string;
  title: string;
  topics: string[];
}

export const SECTIONS: GuideSection[] = [
  {
    id: 'start',
    title: 'Start here',
    topics: ['welcome', 'sign-in', 'help', 'setup-checklist'],
  },
  {
    id: 'access',
    title: 'Users and access',
    topics: ['people', 'levels', 'activity-log'],
  },
  {
    id: 'infra',
    title: 'Infra',
    topics: ['servers', 'projects', 'environments', 'integrations', 'git-and-tags', 'project-statuses'],
  },
  {
    id: 'monitoring',
    title: 'Monitoring: how it works',
    topics: ['overview', 'up-down', 'slow', 'ssl', 'dns-cloudflare', 'grouping', 'not-checked', 'incidents', 'permissions'],
  },
  {
    id: 'alerts',
    title: 'Monitoring: setting up alerts',
    topics: ['teams-channel', 'routes', 'my-teams-chat', 'email', 'quiet-hours', 'site-rules', 'alert-rules'],
  },
  {
    id: 'jobbag',
    title: 'JobBag',
    topics: ['vendors', 'clients-jobs', 'payments', 'reminders', 'notes-attachments', 'outbox'],
  },
  {
    id: 'lists',
    title: 'Lists and Excel',
    topics: ['finding', 'export', 'import', 'mass-edit'],
  },
  {
    id: 'help',
    title: 'Troubleshooting',
    topics: ['no-alerts', 'down-but-opens', 'ssl-and-down', 'dns-not-ours', 'too-many-alerts', 'import-skipped', 'cant-delete', 'cant-see'],
  },
  {
    id: 'glossary',
    title: 'Glossary',
    topics: ['terms'],
  },
];

export interface GuideTopic {
  section: string;
  slug: string;
  path: string; // "section/slug"
  title: string;
  text: string;
}

const titleOf = (md: string) => /^#\s+(.+)$/m.exec(md)?.[1].trim() ?? 'Untitled';

export const TOPICS: GuideTopic[] = SECTIONS.flatMap((s) =>
  s.topics.flatMap((slug) => {
    const text = files[`./${s.id}/${slug}.md`];
    return text ? [{ section: s.id, slug, path: `${s.id}/${slug}`, title: titleOf(text), text }] : [];
  }),
);

/** "img/name.png" (as written in a topic) → its built URL */
export const IMAGES: Record<string, string> = Object.fromEntries(
  Object.entries(imageFiles).map(([k, v]) => [k.replace(/^\.\//, ''), v]),
);

export const topicByPath = (p: string) => TOPICS.find((t) => t.path === p);

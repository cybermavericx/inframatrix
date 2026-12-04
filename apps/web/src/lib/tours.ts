/**
 * Guided lessons ("Getting started"): task-based walkthroughs that teach the real work: open the right
 * screen, open the form, explain each field in plain words, and let the person do it (the highlighted
 * button stays clickable; "Show me" clicks it for them, only for steps that open something, never for
 * Save). Steps point at:
 *   - `tour`: an element marked data-tour="…";
 *   - `field`: a form field by its name, in the open dialog;
 *   - `sel` (+ `text`): any element by CSS selector, optionally the one whose text starts with `text`.
 * A step whose element never appears (e.g. a button the person has no permission for) is skipped, and
 * a lesson is listed only for people with access to that work, so every lesson fits the person.
 * Seen / completed is remembered per user in this browser (localStorage).
 */
export interface Target {
  tour?: string;
  field?: string;
  sel?: string;
  /** with `sel`: the element whose text starts with this */
  text?: string;
  /** look only inside the topmost open dialog */
  inDialog?: boolean;
  /** highlight this ancestor of the element found (e.g. '.card') */
  up?: string;
}
export interface TourStep {
  title: string;
  body: string;
  /** open this page first */
  path?: string;
  target?: Target;
  /** the person does this: 'click' the highlighted element (moves on by itself), or 'fill' it in */
  do?: 'click' | 'fill';
  /** for a 'click' step that only opens something: offer "Show me" (the tour clicks it) */
  showMe?: boolean;
  /** move on by itself when this appears (e.g. after Save) */
  doneWhen?: Target;
  /** skip this step at once when the step before it was skipped (it needs what that step opens) */
  chained?: boolean;
  /** when its element isn't there (e.g. the form wasn't opened), still explain it in a centred card */
  orCenter?: boolean;
}
export type Can = (action: string, resource: string) => boolean;
export interface Tour {
  id: string;
  name: string;
  group: 'Start here' | 'Infra' | 'JobBag' | 'Your account';
  minutes: number;
  /** one line for the Getting started list */
  summary: string;
  /** listed only when this is true for the person */
  can?: (can: Can) => boolean;
  steps: TourStep[];
}

/** bump when lessons change enough to offer them again */
const VERSION = 2;

const dialogBtn = (text: string): Target => ({ sel: '[role=dialog]:not(.tour-card) button', text, inDialog: true });
const field = (name: string): Target => ({ field: name });

// ---------------------------------------------------------------- start here

export const WELCOME: Tour = {
  id: 'welcome',
  name: 'Welcome to InfraMatrix',
  group: 'Start here',
  minutes: 1,
  summary: 'What InfraMatrix is for and how the screens are laid out.',
  steps: [
    {
      title: 'Welcome to InfraMatrix',
      body: 'InfraMatrix is where your team records its infrastructure and its suppliers.\n• Infra: projects, where each one is hosted (servers, URLs, code), the technology it uses, and site monitoring.\n• JobBag: vendors and their services, payments to vendors, billing to clients, jobs and reminders.\nThis 1-minute tour shows you around; then the Getting started list teaches each task step by step.',
    },
    {
      target: { tour: 'modules' },
      title: 'Modules',
      body: 'Dashboard is the overview. Infra and JobBag are the two modules. You see only what you have access to; ask an administrator if something is missing.',
    },
    {
      target: { tour: 'sidebar' },
      title: 'Screens',
      body: 'Inside a module, its screens are listed here (for example Projects, Servers, Monitoring in Infra; Vendors, Payments, Reminders in JobBag).',
    },
    {
      target: { tour: 'content' },
      title: 'Every list works the same way',
      body: 'Search box, Filters, + New, Export to Excel. Click any row to open it: you see its details, its full change history, notes and reminders.',
    },
    {
      target: { tour: 'help' },
      title: 'Help is always one click away',
      body: 'This ? button opens Getting started (step-by-step lessons), a tour of the screen you are on, and the keyboard shortcuts. Getting started opens next.',
    },
  ],
};

// ---------------------------------------------------------------- Infra

const FIND_HOSTING: Tour = {
  id: 'find-hosting',
  name: 'Find where a site is hosted',
  group: 'Infra',
  minutes: 1,
  summary: 'Look up a site by URL, domain or IP and see its server.',
  can: (c) => c('read', 'infra.projects'),
  steps: [
    {
      path: '/infra/projects',
      target: { tour: 'search' },
      do: 'fill',
      title: 'Search by anything you know',
      body: 'Type part of a URL or domain, an IP address, a server name, a project or a person (POC). The list filters as you type. Try it now, or press Next.',
    },
    {
      target: { sel: 'td.col-hosting' },
      title: 'Where it runs',
      body: 'Each project lists its environments: the badge (Live, Staging, UAT), the server and its IP, and the URL. Click a line to open that environment.',
    },
    {
      target: { tour: 'project-views' },
      title: 'One row per site: "By hosting"',
      body: '"By hosting" lists every environment on its own row. Filter or group it by server to see everything that runs on one server.',
    },
    {
      path: '/infra/servers',
      target: { tour: 'search' },
      title: 'Starting from a server',
      body: 'On Servers, search by server name, public or private IP. Open a server: "Hosting on this server" lists every site on it, with its tags and full history.',
    },
  ],
};

const ADD_PROJECT: Tour = {
  id: 'add-project',
  name: 'Add a project and its hosting',
  group: 'Infra',
  minutes: 4,
  summary: 'Create a project, add its live/staging environments and integrations, then publish it.',
  can: (c) => c('create', 'infra.projects'),
  steps: [
    {
      path: '/infra/projects',
      target: { tour: 'new' },
      do: 'click',
      showMe: true,
      title: 'Start a new project',
      body: 'Click + New project. (Following along creates a real project only when you click Save; you can close the form at any time.)',
    },
    { target: field('name'), do: 'fill', title: 'Name', body: 'The project\'s name, as the team calls it (usually the site or product name).' },
    {
      target: field('status'),
      title: 'Status',
      body: 'Active for a running project. On hold keeps monitoring its sites; Archived, Suspended and Transferred switch monitoring off for this project.',
    },
    {
      target: field('pocUserId'),
      title: 'Point of Contact (needed to publish)',
      body: 'The person responsible for this project. Type part of a name or e-mail to find them. The POC can also receive this project\'s site alerts.',
    },
    { target: field('developerIds'), title: 'Developers', body: 'Everyone working on the project: pick any number of people.' },
    {
      target: field('amcStatus'),
      title: 'AMC (maintenance contract)',
      body: 'If the client has an annual maintenance contract, set it to active and fill in AMC from / AMC to. Leave it empty if there is none.',
    },
    {
      target: dialogBtn('Save project'),
      do: 'click',
      doneWhen: { sel: '[role=dialog] h3', text: 'Edit project' },
      title: 'Save',
      body: 'Click Save project. The environments can be added once the project is saved. (Press Next to keep reading without saving.)',
    },
    {
      target: { sel: '[role=dialog] .tabs button', text: 'Environments', inDialog: true },
      do: 'click',
      showMe: true,
      title: 'Where it runs: Environments',
      body: 'Open the Environments tab. Add one environment per place the site runs: Live, and Staging or UAT if they exist.',
    },
    {
      target: dialogBtn('+ Add environment'),
      do: 'click',
      showMe: true,
      orCenter: true,
      title: 'Add an environment',
      body: 'Click + Add environment.',
    },
    { orCenter: true, target: field('type'), title: 'Type and URL', body: 'Type: live, staging or UAT. URL: the full address (https://…). Live URLs are monitored automatically from the moment you save.' },
    {
      target: field('serverId'),
      orCenter: true,
      title: 'Server',
      body: 'The server it runs on. Type the server\'s name, or its public or private IP if that is all you know. Missing? An admin adds it under Infra → Servers.',
    },
    {
      target: field('gitProviderId'),
      orCenter: true,
      title: 'Code: git, repo, branch, CI/CD',
      body: 'Where the code lives: the git provider, the repository URL and the branch deployed here. CI/CD: auto, manual or disabled (give the reason if disabled). All are needed to publish.',
    },
    {
      target: field('checklistCompleted'),
      orCenter: true,
      title: 'Go-live checklist',
      body: 'For Live: tick it when the go-live checklist is done, and attach the document, who submitted it, the date and the version. Not done yet? Write the reason instead.',
    },
    {
      target: dialogBtn('Save environment'),
      orCenter: true,
      title: 'Save the environment, then its integrations',
      body: 'Save environment. Under each environment, + Add records its integrations: CMS, PHP/framework version, database, Cloudflare, mail, analytics… with the identifier or version. Outdated versions are flagged automatically.',
    },
    {
      orCenter: true,
      target: dialogBtn('Publish'),
      title: 'Publish when it is complete',
      body: 'A project stays Draft until everything required is filled; the red list at the top says exactly what is missing. When it shows Ready, click Publish.',
    },
  ],
};

const ADD_SERVER: Tour = {
  id: 'add-server',
  name: 'Add a server',
  group: 'Infra',
  minutes: 2,
  summary: 'Record a new server with its provider, panel and IP addresses.',
  can: (c) => c('create', 'infra.servers'),
  steps: [
    { path: '/infra/servers', target: { tour: 'new' }, do: 'click', showMe: true, title: 'New server', body: 'Click + New.' },
    { target: field('serverName'), do: 'fill', title: 'Server name', body: 'The name used by the team and in the cloud console (for example the VM name).' },
    { target: field('provider'), title: 'Where it is', body: 'Provider (Azure, AWS, Contabo, On-prem…), the subscription and the location / region.' },
    { target: field('panel'), title: 'Panel and OS', body: 'The hosting panel (CloudPanel, Plesk or none) and the operating system and version.' },
    {
      target: field('publicIp'),
      title: 'IP addresses (important)',
      body: 'Public and private IP. People find a server by its IP in every dropdown, and Monitoring uses the public IP to check that each site\'s DNS points to this server.',
    },
    { target: field('status'), title: 'Status and capacity', body: 'Active, in maintenance or decommissioned, and how many sites it can host.' },
    { target: { sel: '[role=dialog] button.btn-primary', text: 'Save', inDialog: true }, title: 'Save', body: 'Click Save. Open the server later to tag it (e.g. "patch pending") and to see every site hosted on it.' },
  ],
};

const MONITORING: Tour = {
  id: 'monitoring',
  name: 'Watch your sites (Monitoring)',
  group: 'Infra',
  minutes: 2,
  summary: 'Read the site status, check a site now, see its history, handle an incident.',
  can: (c) => c('read', 'infra.monitoring'),
  steps: [
    {
      path: '/infra/monitoring',
      title: 'Site monitoring',
      body: 'Every Live environment with a URL is checked automatically from the InfraMatrix server: is it up, how fast, its SSL certificate and its DNS. Nothing to set up per site.',
    },
    {
      target: { tour: 'mon-status' },
      title: 'Right now',
      body: 'How many sites are down and when the last check ran. When several sites of one server (or of Cloudflare) fail together, a warning names the likely cause, and you get one alert for the group.',
    },
    {
      target: { tour: 'mon-filters' },
      do: 'click',
      title: 'Show only what matters',
      body: 'Click any line to list only those sites: Down, SSL problem, DNS not pointing to our server, Cloudflare checks, or sites not being checked. Click All sites to go back.',
    },
    {
      target: { tour: 'row-actions' },
      title: 'Each site',
      body: 'History: every check and incident of the last 7 days. Check now: check it this minute. Edit: its own interval or alert rules, or Pause it during planned maintenance.',
    },
    {
      target: { sel: '[data-tour=mon-tabs] button', text: 'Incidents' },
      do: 'click',
      showMe: true,
      title: 'Incidents',
      body: 'Every outage and certificate/DNS problem, open and closed. Click "I\'m on it" to tell the team you are handling one: its repeat alerts stop.',
    },
  ],
};

const ALERTS: Tour = {
  id: 'alerts',
  name: 'Get site alerts in Teams',
  group: 'Infra',
  minutes: 2,
  summary: 'Receive the alerts of your sites in your own Teams chat; admins route alerts to channels.',
  can: (c) => c('read', 'infra.monitoring'),
  steps: [
    {
      path: '/infra/monitoring',
      target: { sel: '[data-tour=mon-tabs] button', text: 'Who gets alerts' },
      do: 'click',
      showMe: true,
      title: 'Who gets alerts',
      body: 'Open "Who gets alerts".',
    },
    {
      target: { sel: 'h3', text: 'My Teams chat', up: '.card' },
      title: 'Your own Teams chat',
      body: 'To get alerts in Teams: in Teams open the Workflows app → "Send webhook alerts to a chat" → copy the URL, paste it here and Save. Use "Send test" to check it. Alerts that routes send to you (or to the projects you are POC of) then arrive there.',
    },
    {
      target: { sel: 'button', text: '+ Add channel' },
      title: 'Team channels (admins)',
      body: 'A Monitoring admin adds a Teams channel the same way (Workflows → "Send webhook alerts to a channel"). The URL is stored encrypted and never shown again.',
    },
    {
      target: { sel: 'button', text: '+ Add route' },
      title: 'Routes: which sites → who (admins)',
      body: 'A route sends alerts for All sites, one server, one project or one site, or each project\'s POC, to a channel, a person or a group. Without any route, incidents are recorded but nobody is alerted.',
    },
  ],
};

const PROJECT_STATUS: Tour = {
  id: 'project-status',
  name: 'Archive a project or change its status',
  group: 'Infra',
  minutes: 1,
  summary: 'Archive, suspend or transfer a project, and what that does to monitoring.',
  can: (c) => c('update', 'infra.projects'),
  steps: [
    {
      path: '/infra/projects',
      target: { tour: 'status-col' },
      title: 'Status',
      body: 'To archive a project (or mark it suspended or transferred): open it, change Status, Save project. Its sites stop being checked within a minute, their open incidents close and no more alerts are sent. Set it back to Active to resume.',
    },
    {
      target: { sel: '.sidebar a', text: 'Project Statuses' },
      title: 'The list of statuses (admins)',
      body: 'Admins add or rename statuses here, and choose for each whether its projects are monitored. A status that any project still uses cannot be deleted.',
    },
  ],
};

// ---------------------------------------------------------------- JobBag

const JOBBAG_FIND: Tour = {
  id: 'jobbag-find',
  name: 'Look up a vendor, service or payment',
  group: 'JobBag',
  minutes: 1,
  summary: 'Find what we buy, from whom, what it costs, when it expires and what is due.',
  can: (c) => c('read', 'jobbag.vendor-services') || c('read', 'jobbag.payments') || c('read', 'jobbag.vendors'),
  steps: [
    {
      path: '/jobbag/vendor-services',
      target: { tour: 'search' },
      title: 'What we buy',
      body: 'Vendor services lists everything we buy (domains, hosting, licences, subscriptions) with the vendor, expiry date and status. Search by name or vendor; filter by expiry to see what renews soon.',
    },
    {
      target: { sel: 'tbody tr' },
      title: 'Open one',
      body: 'Click a row: its details show the cost, the dates, every payment made for it and which clients are billed for it, its reminders and its full history.',
    },
    {
      path: '/jobbag/payments',
      target: { tour: 'search' },
      title: 'What is due',
      body: 'Payments lists every payment to vendors (outgoing) and billing to clients (incoming), with the due date and status (due, paid, overdue). Filter by status or due date to see what needs paying.',
    },
  ],
};

const VENDOR: Tour = {
  id: 'vendor',
  name: 'Add a vendor and its service',
  group: 'JobBag',
  minutes: 3,
  summary: 'Record a supplier, then the service you buy from them (with cost and expiry).',
  can: (c) => c('create', 'jobbag.vendors'),
  steps: [
    { path: '/jobbag/vendors', target: { tour: 'new' }, do: 'click', showMe: true, title: 'New vendor', body: 'Vendors are the companies we pay. Click + New.' },
    { target: field('vendorName'), do: 'fill', title: 'Vendor name', body: 'The company name as on its invoices.' },
    { target: field('pocName'), title: 'Their contact', body: 'Name, e-mail and phone of the person we deal with.' },
    { target: field('paymentMethod'), title: 'How we pay them', body: 'Card, cash, cheque or online; plus their billing name, address and TRN for invoices.' },
    { target: { sel: '[role=dialog] button.btn-primary', text: 'Save', inDialog: true }, title: 'Save the vendor', body: 'Click Save (or Next to keep reading).' },
    {
      path: '/jobbag/vendor-services',
      target: { tour: 'new' },
      do: 'click',
      showMe: true,
      title: 'The service we buy',
      body: 'Each thing we buy from a vendor (a domain, hosting, a licence, a subscription) is a Vendor service. Click + New.',
    },
    { target: field('vendorId'), title: 'Vendor', body: 'Type to find the vendor.' },
    { target: field('serviceName'), title: 'Service', body: 'What it is, e.g. "example.com domain" or "Microsoft 365 – 10 users".' },
    { target: field('cost'), title: 'Cost', body: 'Cost, currency, quantity and how often it is charged.' },
    {
      target: field('expiryDate'),
      title: 'Dates and renewal',
      body: 'Start and expiry date, and whether it renews (and how often). Set a reminder on the service so nobody misses the renewal.',
    },
  ],
};

const PAYMENT: Tour = {
  id: 'payment',
  name: 'Record a payment or bill a client',
  group: 'JobBag',
  minutes: 3,
  summary: 'Pay a vendor or bill a client, once or on a schedule; mark it paid.',
  can: (c) => c('create', 'jobbag.payments'),
  steps: [
    {
      path: '/jobbag/payments',
      title: 'Payments link everything',
      body: 'A payment ties a vendor service to the vendor we pay and, optionally, the client we bill for it. A client\'s services and a service\'s clients are worked out from payments.',
    },
    { target: { tour: 'new' }, do: 'click', showMe: true, title: 'New payment', body: 'Click + New.' },
    { target: field('direction'), title: 'Direction', body: 'Outgoing = we pay a vendor. Incoming = we bill a client.' },
    { target: field('vendorServiceId'), title: 'For service', body: 'Which vendor service it is for. Type to find it.' },
    { target: field('clientId'), title: 'Client (optional)', body: 'The client this cost is billed to, if any.' },
    { target: field('amount'), title: 'Amount', body: 'Amount, currency, how it is paid, and "For what" in words.' },
    {
      target: field('frequency'),
      title: 'Repeats',
      body: 'One time, or weekly / monthly / quarterly / half-yearly / yearly / every N months. For a repeating payment, "Contract ends" is optional: blank means it repeats until stopped.',
    },
    {
      target: field('periodFrom'),
      title: 'Period and due date',
      body: 'Enter Period from: Period to and Due date fill in by themselves from the repeat (you can change them).',
    },
    { target: { sel: '[role=dialog] button.btn-primary', text: 'Save', inDialog: true }, title: 'Save', body: 'Click Save (or Next to keep reading).' },
    {
      target: { tour: 'row-actions' },
      title: 'Mark paid, schedule',
      body: 'Mark paid: records the payment and, for a repeating one, creates the next one. Generate schedule: creates all the coming payments at once. Due and overdue payments are highlighted on the Dashboard.',
    },
  ],
};

const REMINDER: Tour = {
  id: 'reminder',
  name: 'Set a reminder on anything',
  group: 'JobBag',
  minutes: 1,
  summary: 'Get reminded about a renewal, a payment or any record, and resolve it with a note.',
  can: (c) => c('read', 'jobbag.reminders'),
  steps: [
    {
      path: '/jobbag/vendor-services',
      target: { sel: 'tbody tr' },
      title: 'Open the record',
      body: 'Reminders attach to any record: a service, a payment, a vendor, a client, a project, an environment… Open the record (click its row).',
    },
    {
      title: 'Add the reminder',
      body: 'In the record\'s details, click "+ Add reminder": a title, Remind on (date and time), Repeat, a message, and the recipients (people, groups or extra e-mails). It is e-mailed to them when due.',
    },
    {
      path: '/jobbag/reminders',
      target: { tour: 'search' },
      title: 'All reminders in one place',
      body: 'Reminders lists them all (due, waiting, resolved). When it is handled, Resolve it with a short note; a repeating reminder then schedules the next one.',
    },
  ],
};

// ---------------------------------------------------------------- everyone

const LISTS: Tour = {
  id: 'lists',
  name: 'Search, filter, export and edit many at once',
  group: 'Your account',
  minutes: 2,
  summary: 'The tools every list has: search, filters, group by, Excel, mass edit.',
  steps: [
    { path: '/infra/servers', target: { tour: 'search' }, title: 'Search and Filter & group', body: 'Type to search any column. "Filter & group" builds exact filters on any field (also of related records) and groups the list with counts. Filters stay in the address, so you can share the link.' },
    { target: { tour: 'export' }, title: 'Excel', body: 'Export the list, or only the ticked rows, choosing the columns. Import loads an edited file back (records are matched, not duplicated).' },
    { target: { sel: 'tbody tr td input[type=checkbox]' }, title: 'Change many at once', body: 'Tick rows to delete them, export them or Mass edit: set one field to the same value on all of them.' },
    { target: { tour: 'row-actions' }, title: 'One record', body: 'Edit or Delete here. Every change is kept in the record\'s history (who, when, old → new).' },
  ],
};

const SECURITY: Tour = {
  id: 'security',
  name: 'Secure your account',
  group: 'Your account',
  minutes: 1,
  summary: 'Turn on two-factor authentication and change your password.',
  steps: [
    {
      path: '/security',
      target: { sel: 'main h1', text: 'Security' },
      title: 'Security',
      body: 'Turn on two-factor authentication with an authenticator app (it may be required for your account), and change your password here.',
    },
  ],
};

/** the Getting started list, in order */
export const LESSONS: Tour[] = [WELCOME, FIND_HOSTING, ADD_PROJECT, ADD_SERVER, MONITORING, ALERTS, PROJECT_STATUS, JOBBAG_FIND, VENDOR, PAYMENT, REMINDER, LISTS, SECURITY];

/** "Tour of this page" from the Help menu */
export function pageTour(path: string): Tour | null {
  if (path.startsWith('/infra/projects')) return FIND_HOSTING;
  if (path.startsWith('/infra/monitoring')) return MONITORING;
  if (path.startsWith('/infra/servers')) return LISTS;
  if (path.startsWith('/jobbag/payments')) return PAYMENT;
  if (path.startsWith('/jobbag/vendors') || path.startsWith('/jobbag/vendor-services')) return VENDOR;
  if (/^\/(infra|jobbag)\/[^/]+/.test(path)) return LISTS;
  return null;
}

// ---------------------------------------------------------------- remembered per user

const key = (userId: number | string | undefined, tourId: string, kind: 'seen' | 'done') =>
  `imx-tour:${userId ?? 'anon'}:${tourId}:${kind}:v${VERSION}`;

function read(k: string, fallback: boolean): boolean {
  try {
    return localStorage.getItem(k) === '1';
  } catch {
    return fallback;
  }
}
function write(k: string) {
  try {
    localStorage.setItem(k, '1');
  } catch {
    /* private mode: shown again next visit */
  }
}

/** opened at least once (so it isn't offered again by itself) */
export const tourSeen = (u: number | string | undefined, id: string) => read(key(u, id, 'seen'), true);
/** finished to the end (ticked in Getting started) */
export const tourDone = (u: number | string | undefined, id: string) => read(key(u, id, 'done'), false);
export const markTourSeen = (u: number | string | undefined, id: string) => write(key(u, id, 'seen'));
export const markTourDone = (u: number | string | undefined, id: string) => {
  write(key(u, id, 'seen'));
  write(key(u, id, 'done'));
};
/** read once into state: which lessons this person has seen / finished */
export function tourState(u: number | string | undefined) {
  return {
    seen: LESSONS.filter((t) => tourSeen(u, t.id)).map((t) => t.id),
    done: LESSONS.filter((t) => tourDone(u, t.id)).map((t) => t.id),
  };
}

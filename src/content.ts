// Everything the site says. Facts come from Lakshay's resume; edit them here.

export const person = {
  name: 'Lakshay Vardhan',
  role: 'Python backend developer',
  employer: 'Easebuzz',
  location: 'Pune, India',
  email: 'vardhanlakshay@gmail.com',
  linkedin: 'https://www.linkedin.com/in/vardhanlakshay/',
  github: 'https://github.com/nickamma-kahika',
  resume: '/Lakshay_Vardhan_Resume.pdf',
  /** The years are as the resume states them, so they need updating by hand. */
  intro:
    'I have 1.5 years of experience in Python and backend development, building scalable systems for fintech.',
};

export type FileId = 'home' | 'routing' | 'backoffice' | 'experience' | 'skills' | 'contact';
export const files: { id: FileId; name: string; folder?: string; label: string; /** For the narrow strip on a phone. */ short?: string; /** The line under it on the home page. */ about?: string }[] = [
  { id: 'home', name: 'README.md', label: 'Home' },
  { id: 'routing', name: 'routing.py', folder: 'projects', label: 'Bank routing', short: 'Routing', about: 'Choosing a sponsor bank for each UPI payment' },
  { id: 'backoffice', name: 'backoffice.py', folder: 'projects', label: 'Back office', about: 'Merchant pricing, profiles and approvals' },
  { id: 'experience', name: 'experience.log', label: 'Experience', about: 'Easebuzz since June 2025, Cognizant from 2021 to 2023' },
  { id: 'skills', name: 'skills.toml', label: 'Skills', about: 'Django, PostgreSQL, Redis, Kafka and AWS' },
  { id: 'contact', name: 'contact.sh', label: 'Contact', about: 'Email, LinkedIn, GitHub and resume' },
];

export type Figure = { value: string; label: string };

export const routing = {
  title: 'UPI acquirer bank routing',
  lead: 'I developed a payment routing ecosystem that chooses a sponsor bank for each transaction, across UPI and UPI Autopay.',
  figures: [
    { value: '3–5 million', label: 'transactions a day' },
    { value: '400 TPS', label: 'peak throughput' },
    { value: '30 ms', label: 'P95 routing latency at peak' },
    { value: '60 ms', label: 'P99 routing latency at peak' },
  ] as Figure[],
  loop: [
    { title: 'Choose', body: 'A Thompson Sampling engine picks the sponsor bank for each payment.' },
    { title: 'Observe', body: 'Success or failure and the response time of each payment go onto Kafka.' },
    { title: 'Score', body: 'The pipeline keeps updating each gateway’s reward and penalty scores.' },
    { title: 'Forget', body: 'Gamma-based discounting makes recent results count for more than old ones.' },
  ],
  stack: ['Python', 'Django', 'Kafka', 'Redis', 'PostgreSQL', 'AWS', 'Pinot', 'Docker'],
};

export const backoffice = {
  title: 'Back office for merchant management',
  lead: 'I developed and maintained the Django REST APIs of an internal platform for managing merchants, their pricing and their payment settings.',
  parts: [
    { title: 'Pricing', body: 'Merchant Discount Rate (MDR) and subvention settings, so each merchant can have its own pricing and payment requirements.' },
    { title: 'Merchant profiles', body: 'Updates to merchant details and payment-related configuration through Django REST APIs.' },
    { title: 'Faster data access', body: 'Database queries optimised for reading and updating merchant configuration across relational databases.' },
    { title: 'Reliability', body: 'Production issues resolved, APIs enhanced and changes tested.' },
  ],
  stack: ['Python', 'Django', 'DRF', 'PostgreSQL', 'MySQL', 'Redis'],
};

export const experience = [
  {
    company: 'Easebuzz',
    title: 'Software Development Engineer I',
    place: 'Pune',
    period: 'Jun 2025 to present',
    points: [
      'Develop and maintain Python and Django REST APIs, with the business logic and integrations behind fintech applications.',
      'Optimised PostgreSQL queries and added Redis caching to speed up applications and data access.',
      'Built internal back-office applications and Maker-Checker approval workflows.',
      'Built modular backend services, connected them to React applications, and improved logging, error handling and production monitoring.',
    ],
  },
  {
    company: 'Cognizant',
    title: 'Programmer Analyst',
    place: 'Pune',
    period: 'Sep 2021 to Mar 2023',
    points: [
      'Ran functional, regression, smoke and sanity testing for web applications.',
      'Designed test cases, documented defects in Jira, and worked with developers on fixes and retesting.',
    ],
  },
];

export const education = {
  degree: 'B.Tech',
  school: 'Galgotias College of Engineering and Technology',
  period: 'Aug 2017 to Aug 2021',
};

export const skills = [
  { group: 'Languages', items: ['Python', 'JavaScript'] },
  { group: 'Backend', items: ['Django', 'Django REST Framework', 'REST APIs'] },
  { group: 'Databases', items: ['PostgreSQL', 'MySQL', 'MongoDB', 'Redis', 'Apache Pinot'] },
  { group: 'Messaging', items: ['Apache Kafka'] },
  { group: 'Cloud and DevOps', items: ['AWS (EC2, S3, Lambda)', 'Docker', 'Linux', 'Git'] },
  { group: 'Frontend and testing', items: ['React', 'Unit testing', 'API testing', 'UI testing'] },
];

export const credit = { text: 'Portfolio-as-an-editor idea inspired by', name: 'aahanabobade.com', href: 'https://www.aahanabobade.com/' };

/** Where the terminal's publish command saves files. Must be the repo the site is built from. */
export const repo = { name: 'nickamma-kahika/portfolio', branch: 'main' };

/** Words that search also finds a page by. */
export const mentions: Record<FileId, string> = {
  home: person.intro,
  routing: JSON.stringify([routing, 'project']),
  backoffice: JSON.stringify([backoffice, 'project maker checker']),
  experience: JSON.stringify([experience, education, 'education job work history degree']),
  skills: JSON.stringify([skills, 'stack technologies tools']),
  contact: 'contact hire phone message location Pune India',
};

import { files, person, type FileId } from './content';
import { validPath } from './disk';

// Addresses: / is home, /routing and the like are pages, /files/<path> is a file
// made in the terminal.
export type Route = { kind: 'page'; id: FileId } | { kind: 'file'; path: string } | { kind: 'missing' };

export function parseRoute(pathname: string): Route {
  let p: string;
  try {
    p = decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '');
  } catch {
    return { kind: 'missing' };
  }
  if (p === '') return { kind: 'page', id: 'home' };
  const page = files.find((f) => f.id === p && p !== 'home');
  if (page) return { kind: 'page', id: page.id };
  if (p.startsWith('files/') && validPath(p.slice(6))) return { kind: 'file', path: p.slice(6) };
  return { kind: 'missing' };
}
export const pageHref = (id: FileId) => (id === 'home' ? '/' : `/${id}`);
export const fileHref = (path: string) => `/files/${path.split('/').map(encodeURIComponent).join('/')}`;

export const descriptions: Record<FileId, string> = {
  home: 'Lakshay Vardhan is a Python backend developer at Easebuzz in Pune, building fintech systems with Django, Kafka, Redis and PostgreSQL.',
  routing: 'How a Thompson Sampling router picks a sponsor bank for each UPI payment, at 3–5 million transactions a day, with a live demo.',
  backoffice: 'A merchant management platform in Django: pricing, subvention, merchant profiles and maker-checker approvals, with a demo to try.',
  experience: 'Lakshay Vardhan’s experience: Software Development Engineer at Easebuzz, and Programmer Analyst at Cognizant.',
  skills: 'Python, Django, PostgreSQL, Redis, Apache Kafka, Apache Pinot, AWS, Docker and React.',
  contact: 'Email, LinkedIn, GitHub and resume for Lakshay Vardhan, Python backend developer in Pune.',
};
export const titleOf = (r: Route) => {
  if (r.kind === 'missing') return `Page not found · ${person.name}`;
  if (r.kind === 'file') return `${r.path.split('/').pop()} · ${person.name}`;
  return r.id === 'home' ? `${person.name}, ${person.role}` : `${files.find((f) => f.id === r.id)!.label} · ${person.name}`;
};

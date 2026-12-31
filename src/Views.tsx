import { useState, type FC } from 'react';
import { backoffice, education, experience, person, routing, skills, type FileId, type Figure } from './content';
import { Approval } from './Approval';
import { Beliefs, Chart, Controls, Flow, Note, Scores, useSim } from './Simulator';

const Figures = ({ items }: { items: Figure[] }) => (
  <dl className="figures">
    {items.map((f) => (
      <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>
    ))}
  </dl>
);
const Stack = ({ items }: { items: string[] }) => (
  <section className="split">
    <h2>Built with</h2>
    <p className="big">{items.join(', ')}</p>
  </section>
);

function Home() {
  return (
    <>
      <section className="field hero" aria-labelledby="name">
        <h1 id="name" className="name">{person.name}</h1>
        <div className="hero-text">
          <p className="lead"><strong>{person.role} at {person.employer}, Pune</strong> {person.intro}</p>
          <p className="actions"><a className="button" href={`mailto:${person.email}`}>Email me</a></p>
        </div>
      </section>
      <div className="body">
        <nav aria-label="More of my work">
          <ul className="links">
            <li><a href="/routing"><span>Bank routing</span><small>Choosing a sponsor bank for each UPI payment</small></a></li>
            <li><a href="/backoffice"><span>Back office</span><small>Merchant pricing, profiles and approvals</small></a></li>
            <li><a href="/experience"><span>Experience</span><small>Easebuzz since June 2025, Cognizant from 2021 to 2023</small></a></li>
            <li><a href="/skills"><span>Skills</span><small>Django, PostgreSQL, Redis, Kafka and AWS</small></a></li>
            <li><a href="/contact"><span>Contact</span><small>Email, LinkedIn, GitHub and resume</small></a></li>
          </ul>
        </nav>
      </div>
    </>
  );
}

function Routing() {
  const live = useSim();
  return (
    <>
      <div className="body">
        <header>
          <h1>{routing.title}</h1>
          <p className="lead">{routing.lead}</p>
        </header>
        <Figures items={routing.figures} />
        <section>
          <h2>How each payment teaches the next one</h2>
          <ol className="loop">
            {routing.loop.map((s) => (
              <li key={s.title}><h3>{s.title}</h3><p>{s.body}</p></li>
            ))}
          </ol>
        </section>
      </div>
      <section className="field demo" aria-labelledby="demo">
        <div className="demo-head">
          <div>
            <h2 id="demo">Take a bank down</h2>
            <p>Watch the router notice, move payments away, and come back when the bank recovers.</p>
          </div>
          <Controls live={live} />
        </div>
        <Flow live={live} />
        <div className="demo-foot">
          <Scores sim={live.sim} />
          <Chart sim={live.sim} />
        </div>
        <Beliefs sim={live.sim} />
        <Note />
      </section>
      <div className="body"><Stack items={routing.stack} /></div>
    </>
  );
}

function Backoffice() {
  return (
    <>
      <div className="body">
        <header>
          <h1>{backoffice.title}</h1>
          <p className="lead">{backoffice.lead}</p>
        </header>
        <dl className="rows">
          {backoffice.parts.map((p) => (
            <div key={p.title}><dt>{p.title}</dt><dd>{p.body}</dd></div>
          ))}
        </dl>
      </div>
      <Approval />
      <div className="body"><Stack items={backoffice.stack} /></div>
    </>
  );
}

function Experience() {
  return (
    <div className="body">
      <h1>Experience</h1>
      {experience.map((j) => (
        <section key={j.company} className="split">
          <div>
            <h2>{j.company}</h2>
            <p>{j.title}</p>
            <p className="muted">{j.period}, {j.place}</p>
          </div>
          <ul>{j.points.map((p) => <li key={p}>{p}</li>)}</ul>
        </section>
      ))}
      <section className="split">
        <div>
          <h2>Education</h2>
          <p className="muted">{education.period}</p>
        </div>
        <p>{education.degree}, {education.school}</p>
      </section>
    </div>
  );
}

function Skills() {
  return (
    <div className="body">
      <h1>Skills</h1>
      <dl className="rows large">
        {skills.map((s) => (
          <div key={s.group}><dt>{s.group}</dt><dd>{s.items.join(', ')}</dd></div>
        ))}
      </dl>
    </div>
  );
}

function Contact() {
  const [copied, setCopied] = useState('');
  const copy = () =>
    navigator.clipboard.writeText(person.email).then(
      () => setCopied('Copied'),
      () => setCopied('Copying is blocked here. Select the address instead.'),
    );
  return (
    <>
      <section className="field reach">
        <h1>Contact</h1>
        <p className="email"><a href={`mailto:${person.email}`}>{person.email}</a></p>
        <p className="actions">
          <button type="button" className="button" onClick={copy}>Copy address</button>
          <span role="status">{copied}</span>
        </p>
      </section>
      <div className="body">
      <dl className="rows">
        <div><dt>LinkedIn</dt><dd><a href={person.linkedin} target="_blank" rel="noreferrer">linkedin.com/in/vardhanlakshay</a></dd></div>
        <div><dt>GitHub</dt><dd><a href={person.github} target="_blank" rel="noreferrer">github.com/nickamma-kahika</a></dd></div>
        <div><dt>Resume</dt><dd><a href={person.resume} download>Download the PDF</a></dd></div>
        <div><dt>Based in</dt><dd>{person.location}</dd></div>
      </dl>
      </div>
    </>
  );
}

export const views: Record<FileId, FC> = {
  home: Home, routing: Routing, backoffice: Backoffice, experience: Experience, skills: Skills, contact: Contact,
};

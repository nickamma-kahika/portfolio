import { useEffect, useRef, useState, type FC, type ReactNode } from 'react';
import { backoffice, education, experience, files, person, routing, skills, type FileId, type Figure } from './content';
import { Approval } from './Approval';
import { pageHref } from './routes';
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
/** Every page but the last ends by pointing at the next one. */
const Next = ({ after }: { after: FileId }) => {
  const next = files[files.findIndex((f) => f.id === after) + 1];
  return <p className="next">Next: <a href={pageHref(next.id)}>{next.label}</a></p>;
};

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
      <div className="body contents">
        <nav aria-label="Pages">
          <ul className="links">
            {files.filter((f) => f.about).map((f) => (
              <li key={f.id}><a href={pageHref(f.id)}><span>{f.label}</span><small>{f.about}</small></a></li>
            ))}
          </ul>
        </nav>
      </div>
    </>
  );
}

/** The band that opens a page's demo, and the window the demo runs in. */
function Demo({ ask, about, action, title, children }: { ask: string; about: string; action: string; title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <section className="field cta">
        <div>
          <h2>{ask}</h2>
          <p>{about}</p>
        </div>
        <button type="button" className="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>{action}</button>
      </section>
      {open && <Modal title={title} close={() => setOpen(false)}>{children}</Modal>}
    </>
  );
}
function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!box.current?.open) box.current?.showModal();
  }, []);
  return (
    <dialog ref={box} className="modal" aria-labelledby="demo" onClose={close} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="field demo">
        <div className="modal-head">
          <h2 id="demo">{title}</h2>
          <button type="button" className="button" onClick={() => box.current?.close()}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

/** Runs only while its window is open. */
function BankDemo() {
  const live = useSim();
  return (
    <>
      <div className="demo-head">
        <p>Watch the router notice, move payments away, and come back when the bank recovers.</p>
        <Controls live={live} />
      </div>
      <Flow live={live} />
      <div className="demo-foot">
        <Scores sim={live.sim} />
        <Chart sim={live.sim} />
      </div>
      <Beliefs sim={live.sim} />
      <Note />
    </>
  );
}

function Routing() {
  return (
    <>
      <div className="body opening">
        <header>
          <h1>{routing.title}</h1>
          <p className="lead">{routing.lead}</p>
        </header>
      </div>
      <Demo ask="What happens when a bank fails?" about="Switch one off in a live simulation and watch the payments move." action="Take a bank down" title="Take a bank down">
        <BankDemo />
      </Demo>
      <div className="body">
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
      <div className="body"><Stack items={routing.stack} /><Next after="routing" /></div>
    </>
  );
}

function Backoffice() {
  return (
    <>
      <div className="body opening">
        <header>
          <h1>{backoffice.title}</h1>
          <p className="lead">{backoffice.lead}</p>
        </header>
      </div>
      <Demo ask="Can you approve your own change?" about="Change a merchant’s rate and see who has to say yes." action="Try to approve it" title="Try to approve your own change">
        <Approval />
      </Demo>
      <div className="body">
        <dl className="rows">
          {backoffice.parts.map((p) => (
            <div key={p.title}><dt>{p.title}</dt><dd>{p.body}</dd></div>
          ))}
        </dl>
        <Stack items={backoffice.stack} />
        <Next after="backoffice" />
      </div>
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
      <Next after="experience" />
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
      <Next after="skills" />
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
      <dl className="rows reach-rows">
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

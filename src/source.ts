import { backoffice, education, experience, files, person, skills, type FileId } from './content';

// What the Source view shows for each file. Text files are built from
// content.ts, so the two views cannot disagree.
const q = (s: string) => JSON.stringify(s);

export const source: Record<FileId, string> = {
  home: `# ${person.name}

${person.role} at ${person.employer}, ${person.location}.

${person.intro}

## Pages

${files.filter((f) => f.about).map((f) => `- ${f.folder ? `${f.folder}/` : ''}${f.name}: ${f.about}`).join('\n')}
`,
  routing: `"""Discounted Thompson Sampling for choosing a sponsor bank.

An illustration of the technique behind the demo on this page.
This is not Easebuzz's production code.
"""
import random
from dataclasses import dataclass

GAMMA = 0.99  # how much of the past to keep after each payment


@dataclass
class Bank:
    name: str
    wins: float = 0.0
    losses: float = 0.0

    def draw(self) -> float:
        """Guess this bank's success rate, given what we have seen."""
        return random.betavariate(self.wins + 1, self.losses + 1)


def choose(banks: list[Bank]) -> Bank:
    # Uncertain banks draw widely, so they still get tried now and then.
    return max(banks, key=Bank.draw)


def record(banks: list[Bank], used: Bank, ok: bool, latency_ms: int) -> None:
    for bank in banks:
        bank.wins *= GAMMA
        bank.losses *= GAMMA

    # A slow success earns a little less than a fast one.
    reward = max(0.0, 1 - latency_ms / 5000) if ok else 0.0
    used.wins += reward
    used.losses += 1 - reward


if __name__ == "__main__":
    # Made-up banks. The router is never told these rates.
    rates = {"A": 0.90, "B": 0.97, "C": 0.84, "D": 0.93}
    banks = [Bank(name) for name in rates]
    sent = dict.fromkeys(rates, 0)
    for _ in range(5000):
        bank = choose(banks)
        sent[bank.name] += 1
        record(banks, bank, random.random() < rates[bank.name], 800)
    for name, count in sent.items():
        print(f"Bank {name}: {count / 50:.0f}% of payments, {rates[name]:.0%} succeed")
`,
  backoffice: `"""${backoffice.title}."""

STACK = [${backoffice.stack.map(q).join(', ')}]

WORK = {
${backoffice.parts.map((p) => `    ${q(p.title)}: (\n        ${q(p.body)}\n    ),`).join('\n')}
}


# Maker-checker in miniature, as in the demo on this page.
# An illustration, not Easebuzz's code.
class ChangeRequest:
    def __init__(self, maker: str, field: str, value: str) -> None:
        self.maker = maker
        self.field = field
        self.value = value
        self.status = "pending"

    def approve(self, checker: str) -> None:
        if self.status != "pending":
            raise ValueError("already decided")
        if checker == self.maker:
            raise PermissionError("makers cannot approve their own change")
        self.status = "approved"


if __name__ == "__main__":
    request = ChangeRequest("maker", "MDR", "1.65%")
    try:
        request.approve("maker")
    except PermissionError as error:
        print("Refused:", error)
    request.approve("checker")
    print(request.field, request.value, request.status)
`,
  experience: `${experience
    .map((j) => `[${j.period}] ${j.company}, ${j.place}\n  role: ${j.title}\n${j.points.map((p) => `  - ${p}`).join('\n')}`)
    .join('\n\n')}

[${education.period}] ${education.school}
  degree: ${education.degree}
`,
  skills: skills
    .map((s) => `[${s.group.toLowerCase().replace(/ /g, '_')}]\nuse = [\n${s.items.map((i) => `  ${q(i)},`).join('\n')}\n]\n`)
    .join('\n'),
  contact: `#!/bin/sh
# Say hello
open "mailto:${person.email}"

# Or find me here
open "${person.linkedin}"
open "${person.github}"
`,
};

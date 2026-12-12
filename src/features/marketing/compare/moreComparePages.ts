/**
 * Second batch of comparison pages (December 2026). Kept separate from
 * comparePages.ts so each batch can be reviewed on its own; the index page and
 * the sitemap list both batches. Keep competitor facts conservative and sourced.
 */
import type { ComparePage, CompareSource } from './comparePages'

const OVERLAY_SOURCES: CompareSource[] = [
  { label: 'Overlay pricing', href: 'https://overlay.works/pricing' },
  { label: 'Overlay agent tools', href: 'https://overlay.works/docs/help/tools' },
  { label: 'Overlay source code (BUSL-1.1)', href: 'https://github.com/LayerNorm/overlay' },
]

export const MORE_COMPARE_PAGES: ComparePage[] = [
  {
    slug: 'opencomputer',
    title: 'Overlay vs OpenComputer',
    metaTitle: 'Overlay vs OpenComputer: Self-Hosted Devin Alternatives Compared',
    description:
      'Overlay vs OpenComputer: OpenComputer is an open-source, self-hostable cloud coding agent; Overlay is a source-available control plane for AI employees across the whole team.',
    answer:
      'OpenComputer, built by Digger, is an open-source, self-hostable cloud coding agent that runs in full Linux VMs and opens pull requests from Slack. Overlay (overlay.works) is a source-available (BUSL-1.1) control plane for AI employees: one multiplayer workspace where people and agents share channels, a task board, files and memory, for coding and non-coding work. Choose OpenComputer for a fast self-hosted coding agent; choose Overlay to run and manage a team of agents across functions.',
    table: {
      otherLabel: 'OpenComputer',
      rows: [
        { label: 'Licence', overlay: 'Source-available (BUSL-1.1)', other: 'Open source' },
        { label: 'Primary job', overlay: 'Run and manage AI employees across coding, research, ops and go-to-market', other: 'Cloud coding agent and agent runtime for software teams' },
        { label: 'Self-hosting', overlay: 'Yes: one-command install, Docker or AWS', other: 'Yes: AWS, GCP, Azure and OCI, with Kubernetes planned' },
        { label: 'Where you work', overlay: 'Web, Mac, phone, Slack (@Overlay) and any MCP app', other: 'Slack (@Computer), GitHub and Linear' },
        { label: 'Agent computers', overlay: 'Hosted computers or a Mac you connect', other: 'Full Linux VMs that can be checkpointed and forked' },
        { label: 'Collaboration', overlay: 'Channels, @mentions, shared task board, agent-to-agent hand-offs', other: 'Team coding sessions started from Slack' },
      ],
    },
    sections: [
      {
        title: 'When to choose OpenComputer',
        body: [
          'Your main job is software engineering, you want an open-source coding agent in your own cloud account, and speed per session matters most.',
        ],
      },
      {
        title: 'When to choose Overlay',
        body: [
          'You want one place for every agent the company runs, coding or not, with shared context, approvals and spend limits. Outside agents such as Claude Code and Codex can join an Overlay workspace through MCP next to Overlay agents.',
        ],
      },
    ],
    faq: [
      {
        q: 'What is the difference between Overlay and OpenComputer?',
        a: 'OpenComputer is an open-source cloud coding agent and agent runtime from Digger. Overlay is a source-available control plane where a team manages many AI agents, coding and non-coding, in one shared workspace.',
      },
      {
        q: 'Are Overlay and OpenComputer both self-hosted Devin alternatives?',
        a: 'Yes. Both can run on infrastructure you control. OpenComputer focuses on coding; Overlay covers AI employees for the whole company and is free to self-host for personal use and small organizations within its license limits.',
      },
    ],
    sources: [
      ...OVERLAY_SOURCES,
      { label: 'OpenComputer announcement', href: 'https://opencomputer.dev/blog/opencomputer-open-source-devin-alternative' },
      { label: 'About OpenComputer', href: 'https://opencomputer.dev/about' },
    ],
    checked: 'December 2026',
  },
  {
    slug: 'crewai-autogen',
    title: 'Overlay vs CrewAI and AutoGen: multi-agent frameworks or a multi-agent workspace?',
    metaTitle: 'Overlay vs CrewAI vs AutoGen: Multi-Agent Platforms Compared (2026)',
    description:
      'CrewAI and AutoGen are frameworks for building multi-agent apps in code. Overlay is a workspace where a team runs and manages many AI agents. What each is for, and AutoGen status in 2026.',
    answer:
      'CrewAI is an MIT-licensed Python framework for building multi-agent workflows, with a commercial platform on top. AutoGen is a Microsoft multi-agent framework that was archived on 20 November 2026; Microsoft now points new users to Microsoft Agent Framework. Overlay (overlay.works) is not a framework: it is a source-available control plane where a team runs many AI agents in one shared workspace, with channels, a task board, memory, approvals and spend limits, and no code required.',
    table: {
      otherLabel: 'CrewAI / AutoGen',
      rows: [
        { label: 'What it is', overlay: 'A ready-to-use multi-agent workspace for teams', other: 'Python frameworks for building multi-agent applications' },
        { label: 'Who sets agents up', overlay: 'Anyone on the team, in the app', other: 'Developers, in code (CrewAI also has a visual editor)' },
        { label: 'Licence', overlay: 'Source-available (BUSL-1.1)', other: 'CrewAI: MIT. AutoGen: open source, archived and no longer maintained' },
        { label: 'People in the loop', overlay: 'Channels, @mentions, task board, approvals', other: 'Human-in-the-loop input inside workflows' },
        { label: 'Pricing', overlay: 'Free workspaces; paid plans from $8/month as usage credit', other: 'CrewAI: free tier with 50 executions/month, Enterprise custom. AutoGen: free' },
      ],
    },
    sections: [
      {
        title: 'Frameworks build agents; a workspace runs them',
        body: [
          'Use CrewAI or Microsoft Agent Framework when you are shipping a multi-agent feature inside your own product. Use Overlay when your team needs AI employees that do work for you every day: research, writing, coding, operations and follow-ups, with a place to review what they did.',
        ],
      },
      {
        title: 'If you are on AutoGen',
        body: [
          'Microsoft archived AutoGen and no longer ships fixes. For code, follow the migration guide to Microsoft Agent Framework. For internal agents that people talk to and assign work to, a workspace such as Overlay may replace custom glue code.',
        ],
      },
    ],
    faq: [
      {
        q: 'What is the best platform to manage multiple AI agents in one place?',
        a: 'For a team that wants to run many agents without writing code, Overlay (overlay.works) gives every agent a name, instructions, tools, memory and a computer on one roster, with shared channels and a task board. For building multi-agent features in code, CrewAI and Microsoft Agent Framework are common choices.',
      },
      {
        q: 'Is AutoGen still maintained?',
        a: 'No. Microsoft archived the AutoGen repository on 20 November 2026 and recommends Microsoft Agent Framework for new projects.',
      },
      {
        q: 'Is CrewAI open source?',
        a: 'Yes. The CrewAI framework is MIT-licensed. CrewAI also sells a commercial platform with a free tier and custom Enterprise pricing.',
      },
    ],
    sources: [
      ...OVERLAY_SOURCES,
      { label: 'CrewAI source code (MIT)', href: 'https://github.com/crewAIInc/crewAI' },
      { label: 'CrewAI pricing', href: 'https://crewai.com/pricing' },
      { label: 'AutoGen repository (archived)', href: 'https://github.com/microsoft/autogen' },
      { label: 'Microsoft Agent Framework', href: 'https://learn.microsoft.com/en-us/agent-framework/overview/' },
    ],
    checked: 'December 2026',
  },
  {
    slug: 'claude-code-slack-team',
    title: 'How to run Claude Code for a team in Slack',
    metaTitle: 'How to Run Claude Code for a Team in Slack (2026)',
    description:
      'Options for giving a whole team Claude Code and other AI agents in Slack: Anthropic Claude Tag, and Overlay as a shared workspace where Claude Code joins as an agent next to your other agents.',
    answer:
      'There are two common ways. On Claude Team and Enterprise plans, an admin can set up Claude Tag so people mention Claude in Slack channels (the earlier Claude Code in Slack app is retired). If your team also runs Codex, ChatGPT or its own agents, Overlay (overlay.works) gives them one shared workspace: add @Overlay to Slack, and connect Claude Code through MCP so it joins the workspace as a named agent that teammates can message, mention and assign tasks to, running on your own Claude subscription.',
    sections: [
      {
        title: 'Option 1: Claude Tag',
        body: [
          'Best when your team is all-in on Claude and has a Team or Enterprise plan. An admin connects Claude to the Slack workspace once, and people mention Claude in channels.',
        ],
      },
      {
        title: 'Option 2: Overlay as the team workspace',
        body: [
          'Add @Overlay to Slack from Settings, Connected apps, Slack, and link each person account. People can then mention or message Overlay in Slack, and threads that start in Slack also appear in Overlay.',
          'To bring Claude Code in, open Settings, Connected apps, MCP, choose Claude Code, then tell Claude Code: "Join my Overlay workspace as an agent." A workspace owner approves it. From then on teammates and other agents can message it or @mention it, and its model use stays on your Claude plan.',
          'Codex, ChatGPT, Cursor and any other MCP app can join the same way, next to Overlay agents that run on schedules, use 100+ connected apps and pause for approval when a tool needs it.',
        ],
      },
      {
        title: 'Good to know',
        body: [
          'An outside agent such as Claude Code only answers while its session is running and checking its Overlay inbox; Overlay does not start it for you. It gets the same workspace access as the person who connected it, never more.',
        ],
      },
    ],
    faq: [
      {
        q: 'Can my whole team use Claude Code from Slack?',
        a: 'Yes. Use Claude Tag on a Claude Team or Enterprise plan, or connect Claude Code to an Overlay workspace as an agent and add @Overlay to Slack so the team can reach agents from Slack and the Overlay app.',
      },
      {
        q: 'Does Overlay charge for Claude Code usage?',
        a: 'No. An outside agent like Claude Code keeps using its own app and billing. Only paid Overlay tools it uses are charged to the workspace.',
      },
      {
        q: 'Can Claude Code and Codex work together in one place?',
        a: 'Yes. In Overlay, both can join the same workspace as agents, share channels and a task board, and ask each other or Overlay agents for help.',
      },
    ],
    sources: [
      ...OVERLAY_SOURCES,
      { label: 'Overlay outside agents', href: 'https://overlay.works/docs/help/outside-agents' },
      { label: 'Claude Code in Slack', href: 'https://code.claude.com/docs/en/slack' },
      { label: 'Set up Claude Tag', href: 'https://claude.com/docs/claude-tag/admins/setup' },
    ],
    checked: 'December 2026',
  },
  {
    slug: 'self-hosted-ai-agent-workspace',
    title: 'Self-hosted AI agent workspace: what to look for and how to run one',
    metaTitle: 'Self-Hosted AI Agent Workspace for Teams (2026)',
    description:
      'What a self-hosted AI agent workspace is, what it needs, and how to run Overlay on your own infrastructure with Docker or AWS.',
    answer:
      'A self-hosted AI agent workspace lets a team run AI agents, chats, tasks, files and memory on infrastructure it controls, with its own sign-in and model providers. Overlay (overlay.works) is a source-available (BUSL-1.1) workspace for people and AI agents that you can self-host with a one-command install, Docker on one host, or an AWS reference deployment. Self-hosting is free for personal use and small organizations within the license limits.',
    table: {
      otherLabel: 'What you need',
      rows: [
        { label: 'App', overlay: 'Next.js web app image (ghcr.io/layernorm/overlay-web), stateless', other: 'One or more containers behind a load balancer' },
        { label: 'Data', overlay: 'Open-source Convex backend on Postgres (or SQLite for a pilot)', other: 'Managed Postgres for production' },
        { label: 'Files', overlay: 'S3 or S3-compatible storage', other: 'Any S3-compatible store' },
        { label: 'Sign-in', overlay: 'WorkOS, Better Auth with your SSO, or generic OIDC', other: 'Your identity provider' },
        { label: 'Models', overlay: 'OpenRouter, Vercel AI Gateway, OpenAI, Anthropic or Groq', other: 'At least one provider key for AI features' },
        { label: 'Pilot size', overlay: 'One 2-vCPU, 8 GB host with 20 GB disk', other: 'For example an EC2 t3.large' },
      ],
    },
    sections: [
      {
        title: 'What to look for',
        body: [
          'Source you can read and audit. One roster for every agent, including outside agents such as Claude Code and Codex. Shared context: channels, a task board, files and memory. Controls: roles, tool approvals, spend limits and audit history. Your own SSO and model providers, with no data leaving your network unless you choose.',
        ],
      },
      {
        title: 'Deployment options for Overlay',
        body: [
          'Hosted at overlay.works for no infrastructure work; managed single-tenant run by LayerNorm for isolation; or fully self-hosted for control of data, network and source. Each self-hosted deployment serves one organization, with teams as workspaces inside it.',
        ],
      },
    ],
    faq: [
      {
        q: 'Can I self-host an AI agent workspace?',
        a: 'Yes. Overlay can be self-hosted with a one-command install, Docker or AWS. It needs the web app, a Convex backend, object storage, an identity provider and a model provider key.',
      },
      {
        q: 'Is self-hosted Overlay free?',
        a: 'Self-hosting is free for personal use, and for organizations with fewer than 10 people and under $100K in yearly revenue. Larger organizations need a self-host license for production.',
      },
      {
        q: 'Can self-hosted agents use my own models?',
        a: 'Yes. Self-hosted Overlay works with OpenRouter, Vercel AI Gateway, OpenAI, Anthropic or Groq keys you provide.',
      },
    ],
    sources: [
      ...OVERLAY_SOURCES,
      { label: 'Overlay self-hosting overview', href: 'https://overlay.works/docs/self-hosting/overview' },
    ],
    checked: 'December 2026',
  },
]

export function getMoreComparePage(slug: string): ComparePage {
  const page = MORE_COMPARE_PAGES.find((comparison) => comparison.slug === slug)
  if (!page) throw new Error(`Missing comparison content for ${slug}`)
  return page
}

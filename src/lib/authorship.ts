export type Authorship = 'human' | 'ai';

export const authorshipLabels: Record<Authorship, string> = {
  human: 'Hand-written',
  ai: 'Agent-drafted',
};

/**
 * Shared explainer shown when hovering or clicking an authorship label.
 * This text is the same across all posts.
 */
export const authorshipExplainer = {
  heading: 'Authorship labels',
  entries: [
    {
      kind: 'human' as Authorship,
      label: authorshipLabels.human,
      detail:
        'The text is written by me. I may still use AI agents for spell-checking, light editing, figures, or small interactive widgets.',
    },
    {
      kind: 'ai' as Authorship,
      label: authorshipLabels.ai,
      detail:
        'Interactive paper summaries principally written by an AI agent given access to my papers, notes, and simulation data. The piece may (or may not) be further refined under my direction.',
    },
  ],
};

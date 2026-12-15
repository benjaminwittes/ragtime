import { type CorpusSlug } from '@lawfare/ragtime-client'

/**
 * The home page's white section under the band, from Mary Ford and Samara's
 * mock-up (2026-12, staging): the holdings line, three sample searches and three
 * Lawfare pieces written with RAGtime.
 *
 * A sample is a real search: its words go into the box and its holdings into
 * the Filter, and it runs. The tags are the mock-up's; `corpora` is what they
 * mean to the search. A tag whose corpus is not in the cross-holdings search
 * (Sanctions, today) still shows, and the search goes to the rest.
 */

const SAMPLES: { tags: string[]; q: string; corpora: CorpusSlug[] }[] = [
  {
    tags: ['OLC', 'Presidential', 'FRUS'],
    q: "What has OLC said about the President's power to end a treaty?",
    corpora: ['olc', 'presidential', 'frus'] as CorpusSlug[],
  },
  {
    tags: ['Sanctions', 'Federal Register'],
    q: 'Which entities has OFAC sanctioned under its Russia program?',
    corpora: ['sanctions', 'fr'] as CorpusSlug[],
  },
  {
    tags: ['State codes', 'U.S. Code'],
    q: 'How do state laws define an “election official”?',
    corpora: ['state_codes', 'usc'] as CorpusSlug[],
  },
]

const ARTICLES: { tags: string[]; title: string; byline: string; href: string }[] = [
  {
    tags: ['Litigation'],
    title: "1,444 Cases: The Government's Habeas Non-Compliance Problem",
    byline: 'Katherine Pompilio · Dec 7, 2026',
    href: 'https://www.lawfaremedia.org/article/1-444-cases--the-government%27s-habeas-non-compliance-problem',
  },
  {
    tags: ['Congress', 'State codes'],
    title: 'What the Blue Wave Means for AI Policy',
    byline: 'Lisa Klaassen, Kate Klonick, Athena Smith · Dec 7, 2026',
    href: 'https://www.lawfaremedia.org/article/what-the-blue-wave-means-for-ai-policy',
  },
  {
    tags: ['Presidential', 'Federal Register'],
    title: 'From the Rubble: Rebuilding the NSC in 2029',
    byline: 'Julia Curlee, Kelly Adams-Smith · Dec 9, 2026',
    href: 'https://www.lawfaremedia.org/article/from-the-rubble--rebuilding-the-nsc-in-2029',
  },
]

export function HoldingsSection({
  onSample,
}: {
  onSample: (q: string, corpora: CorpusSlug[]) => void
}) {
  return (
    <section className="rt-hold" id="holdings">
      <div className="rt-hwrap">
        <div className="rt-hhead">
          <h2>One search, all of RAGtime's holdings.</h2>
          <p>
            Docket entries, Executive branch documents, Congressional materials, diplomatic
            law, archives, searched together.
          </p>
        </div>
        <div className="rt-hcol2">
          <div>
            <h3 className="rt-hcl">Sample Searches</h3>
            {SAMPLES.map((s) => (
              <button
                key={s.q}
                type="button"
                className="rt-q"
                onClick={() => onSample(s.q, s.corpora)}
              >
                <span>
                  <span className="rt-tags">
                    {s.tags.map((t) => (
                      <span key={t} className="rt-tag">
                        {t}
                      </span>
                    ))}
                  </span>
                  <span className="rt-qt">{s.q}</span>
                </span>
                <span className="rt-go2" aria-hidden="true">
                  →
                </span>
              </button>
            ))}
          </div>
          <div>
            <h3 className="rt-hcl">Research Powered by RAGtime</h3>
            {ARTICLES.map((a) => (
              <a key={a.href} className="rt-art" href={a.href} target="_blank" rel="noopener noreferrer">
                <span className="rt-tags">
                  {a.tags.map((t) => (
                    <span key={t} className="rt-tag">
                      {t}
                    </span>
                  ))}
                </span>
                <span className="rt-at">{a.title}</span>
                <span className="rt-am">{a.byline}</span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
